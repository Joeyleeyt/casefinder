# Phase 1 prompt: real data in Case Finder

Paste this into Claude Code from inside the `case-finder` folder, or say: "Follow PHASE-1-PROMPT.md".

---

You are working in an existing Next.js 16 app, **Case Finder**, in this folder. It already has the full review UI and a working pipeline that runs on **mock data**. Your job in Phase 1 is to make it run on **real data**: real news sources, real AI calls, and real cases showing up in the existing UI.

The full product spec is in `../case-finder-build-prompt.md`. Read sections 5–10 and 16 before you start (config, case record, pipeline, extraction prompt rules, gates, scoring, routing, compliance). Where that spec says "Claude API", "SerpApi" or "Firecrawl", **this prompt overrides it** (see the decisions below). Also read `AGENTS.md` and `README.md` in this folder: `AGENTS.md` says to read the Next.js docs in `node_modules/next/dist/docs/` before writing Next code.

## Decisions already made (don't change them)

| Topic | Decision |
|---|---|
| AI provider | **OpenLux** (an API gateway that serves Claude models). It accepts the Anthropic Messages format. |
| Models | `claude-haiku-5-5` for the relevance filter and hook sentence. `claude-sonnet-5-5` for extraction. Exact IDs, no date suffix. Put both in `config/ai.json` so they can be changed without code. |
| News search | **Serper.dev** Google News search is the main source. **GDELT** runs alongside it. **Google News RSS** is a backup, used only when Serper fails. |
| Article text | Fetch the page ourselves and extract the text with `@mozilla/readability`. No Firecrawl in this phase. |
| Storage | Keep the existing JSON store (`src/lib/store.ts`, `.data/`) for Phase 1. Supabase and Vercel come in Phase 2. Don't add them now. |
| UI | Keep the existing UI. Only change it where this prompt says so. |
| Facebook / social media | Out of scope. |

## Keys and secrets

- The keys are already in `.env` in this folder: `OPENLUX_API_KEY` and `SERPER_API_KEY`. **Never print, log, echo or commit them**, and never read `.env` back to me.
- Add `OPENLUX_BASE_URL=https://api.openlux.ai` as a default in code (it can be overridden by env).
- Create `.env.example` with the variable names and empty values. `.gitignore` ignores `.env*`, so add a `!.env.example` line.
- Scripts run outside Next, so load `.env` in them (for example `node --env-file=.env` or `dotenv`).

## Step 0: Check what OpenLux supports (do this first)

OpenLux is a third-party gateway, so don't assume every Claude API feature works through it. Write `scripts/check-openlux.ts` and run it. It must test, with tiny requests on `claude-haiku-5-5`:

1. A plain `messages.create` call through the official SDK: `new Anthropic({ apiKey: process.env.OPENLUX_API_KEY, baseURL: process.env.OPENLUX_BASE_URL ?? "https://api.openlux.ai" })` from `@anthropic-ai/sdk`.
2. Structured outputs: `client.messages.parse({ ..., output_config: { format: zodOutputFormat(schema) } })` with `zodOutputFormat` from `@anthropic-ai/sdk/helpers/zod`, reading `response.parsed_output`.
3. `output_config: { effort: "low" }`.
4. Prompt caching (`cache_control: { type: "ephemeral" }` on the system prompt). Check `usage.cache_read_input_tokens` on a second identical call.
5. The Message Batches API (`client.messages.batches.create`). Create one tiny batch, and cancel it if it is accepted.
6. The same plain call on `claude-sonnet-5-5`.

Print a short table: feature → works / fails (with the HTTP status and error message). **Use the results to choose the code paths below**, and include the table in your final report.

## Step 1: AI calls (`src/lib/ai/`)

- `client.ts`: one shared SDK client pointed at OpenLux (as above). Use the SDK's typed errors, not string matching.
- `relevance.ts` (Haiku): "Is this item about a homicide or attempted murder in the US with a named suspect?" It returns `{ relevant: boolean, reason: string }` and implements the existing `RelevanceFilter` interface in `src/lib/pipeline/run.ts`.
- `extract.ts` (Sonnet): implements the existing `Extractor` interface. It returns `Partial<CaseFacts>` plus `ExtractedEvidence[]`, using the types in `src/lib/types.ts`. Build the zod schema in `case-schema.ts` to match those types exactly. Follow the "Extraction prompt rules" in section 7 of the spec. Put all prompt text in `prompts.ts`.
- `hook.ts` (Haiku): one line in the form "[Role] has no idea [what police know]". Keep the current template in `src/lib/pipeline/hook.ts` as the fallback when the AI call fails.
- **Getting JSON back:**
  - If structured outputs worked in Step 0, use `messages.parse` + `zodOutputFormat`.
  - If they didn't, ask for JSON only in the prompt, parse it with the zod schema, and on a validation error retry once with the error message included. **Don't use assistant prefill**, which these models reject.
- **Request rules for these models:**
  - Don't send `temperature`, `top_p` or `top_k`.
  - Don't send `thinking: { type: "disabled" }` or `budget_tokens`.
  - Don't use forced `tool_choice` (`any`/`tool`).
  - Set depth with `output_config.effort` if Step 0 showed it works: `"low"` for relevance and hook, `"medium"` for extraction.
  - Use `max_tokens` around 1,000 for relevance and hook, and 8,000 for extraction.
- Always check `stop_reason` before reading the content. On `"refusal"` or `"max_tokens"`, mark the item `needs_review`. Don't drop it.
- Don't use the server-side fallback beta (`fallbacks`). It is unlikely to work through a gateway.
- **Batches:** only use them if Step 0 showed they work. Otherwise make normal calls with a concurrency limit of 3, and retry on 429/5xx with backoff (the SDK's built-in retries are fine).
- **Cost tracking:** log input and output tokens for every call in the run log. Put prices in `config/ai.json` as USD per 1M tokens, marked "OpenLux snapshot 2026-12-02, verify": Haiku 5.5 is $0.0176 in / $0.0882 out, and Sonnet 5.5 is $0.1765 in / $0.8824 out. Show the estimated cost per run and per 1,000 items.

## Step 2: Collectors (`src/lib/collect/`)

All collectors return the same shape: `{ url, title, publisher, published_at, source_type, state?, snippet? }`.

**Serper (`serper.ts`), main source**
- `POST https://google.serper.dev/news`, header `X-API-KEY: <SERPER_API_KEY>`, JSON body `{ "q": "...", "gl": "us", "hl": "en", "tbs": "qdr:d" }`. Check the request and response fields against Serper's docs and a real response before relying on them.
- Queries: each line of `config/queries.json` × each active state in `config/states.json`.
- Add `"serper_max_calls_per_run"` to `config/ai.json` (default 40), and log how many Serper calls each run used. Credits are prepaid, so never loop without a cap.

**Google News RSS (`google-news-rss.ts`), backup only**
- `https://news.google.com/rss/search?q=<url-encoded query> when:1d&hl=en-US&gl=US&ceid=US:en`
- Use it **only** when Serper fails: an auth or credit error (401/402/403), 429, 5xx, or a network error. Then switch to RSS for the rest of that run, and write a clear line in the run log: "Serper failed (<status>), using Google News RSS".
- Its links are `news.google.com` redirect URLs. Try to follow them to the real article. If the final URL is still on `news.google.com`, keep the item with title, source and date, and mark it "text unavailable" (it skips extraction).

**GDELT (`gdelt.ts`), runs every time alongside Serper**
- `https://api.gdeltproject.org/api/v2/doc/doc?query=<query>&mode=artlist&format=json&maxrecords=250&timespan=1d`
- Example query: `(murder OR homicide) (sentenced OR convicted OR charged) sourcecountry:US sourcelang:english`. `OR` terms must be in brackets. Add a few query variants in `config/queries.json` under a `gdelt` key.
- Space GDELT requests at least 5 seconds apart, and handle an empty or non-JSON response (it happens).

**Prosecutor press releases (`agency-feeds.ts`)**
- Create `config/agencies.json` as described in section 5 of the spec. Seed 2–3 prosecutor or state attorney offices per active state (FL, TX, OH, WA) **that have a working RSS feed**. Verify each feed URL by fetching it. Leave out offices without a feed and list them in your report (RSS.app can cover them later). Mark the file "to be completed by the team".

**Dedupe**
- Use a hash of the normalized URL: lowercase host, no `www.`, no `utm_*` or other tracking params, no fragment. Skip URLs already in the store.
- The same story is often syndicated on sister sites with the same title. If the title and date match an item from this run, keep one and log the duplicates.

## Step 3: Article text (`src/lib/collect/fetch-article.ts`)

- Use `fetch` with a 15 s timeout and a clear user agent, for example `CaseFinder/0.1 (internal research tool)`.
- Respect `robots.txt` (use the `robots-parser` package), and rate-limit to **at most 1 request per second per domain**.
- Extract the text with `@mozilla/readability` + `linkedom` (or `jsdom`).
- On a paywall, block, timeout or very short text (< 400 characters), mark the item "text unavailable", keep it with its snippet, and skip extraction. Log the domains that fail most, so we know whether Firecrawl is worth adding later.
- **Never store the full article text.** It stays in memory for the run only. The store keeps the URL, an excerpt of at most 220 characters, and the verified quotes, as the current code already does.

## Step 4: Wire it together

- `scripts/run-pipeline.ts`:
  - Order: collect → dedupe → prefilter → fetch text → relevance → extract → verify quotes → (existing juvenile and acquittal rules) → merge → save.
  - Use the existing `runPipeline` in `src/lib/pipeline/run.ts` with the real AI functions instead of the mocks. Keep the existing merge logic.
  - Flags: `--limit <n>` (max items sent to AI, default 50), `--state FL`, `--dry-run` (collect and prefilter only, no AI calls, no save).
  - Before any AI calls, print how many items will go to AI and the estimated cost.
  - Write `out/cases-YYYY-MM-DD.csv` sorted by score, and add `out/` to `.gitignore`.
- **Demo vs live data:**
  - Add `DATA_MODE=demo|live` (default `live` once this phase works). Demo uses the current mock seed in `.data/demo.json`. Live uses `.data/live.json`, which starts empty and is filled only by the script.
  - The demo banner, "Reset demo" and "Run weekly re-check" (mock) show only in demo mode.
  - In live mode, show an empty state that says "No cases yet. Run `npm run pipeline` to collect."
- Add npm scripts: `pipeline` (runs `run-pipeline.ts`), `check:openlux`, and `test`.
- The pipeline log page must show the real runs: the source of each item (Serper, RSS or GDELT), the drop reasons, the quote problems, the "text unavailable" items, tokens and estimated cost.

## Step 5: Tests

Use `node:test` run through `tsx` (no extra framework). Write tests for:
- gates: each of the 7 gates for pass, fail and unknown
- score: weights read from config, unknown scores zero, the result is clamped to 0–100
- verify-quotes: curly quotes and whitespace normalized; a missing quote resets the field
- URL normalization and dedupe
- the Serper → RSS fallback, with a mocked failing Serper response

**Don't call real APIs in tests.**

## Step 6: Calibration (only if the file exists)

- If `calibration_set.csv` exists in this folder, build `scripts/calibrate.ts` as described in Phase 1 of the spec, and report the medians and the AUC (target ≥ 0.70).
- If the file doesn't exist, build the script, skip running it, and say so in the report.

## Rules while working

- Read the existing code before changing it, and keep its style. All weights stay in `/config`, never in code.
- Follow section 16 of the spec (compliance): quotes and links only, "Accused" for anyone unconvicted, juvenile cases dropped without storing the name, acquittals reduced to a blocking key, and every extraction, score change and edit logged.
- Keep costs low while testing: use `--limit 10` for your own test runs. Ask me before any run that sends more than 100 items to AI.
- `npm run lint`, `npx tsc --noEmit`, `npm test` and `npm run build` must pass at the end.

## When you're done, stop and report

1. The OpenLux feature table from Step 0, and which code paths you chose because of it.
2. What you built, with the main files.
3. How to run it (exact commands).
4. The results of one real run with `--limit 20`: items collected per source, how many dropped at each stage, cases created, the top 5 cases with score and hook, tokens used and estimated cost per 1,000 items.
5. Test, lint, typecheck and build results.
6. Anything blocked or uncertain: Serper fields, agencies without feeds, domains that block fetching, and OpenLux features that failed.

Don't start Phase 2 (Supabase, Vercel, login, cron jobs, Telegram).
