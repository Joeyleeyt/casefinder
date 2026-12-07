# Case Finder

Internal tool that ranks public US homicide cases against the profile of top-performing
interrogation videos. Phase 1: real news sources, real AI calls, cases in the review UI.
Live data is stored in Supabase (see "Database" below); demo data stays in a local JSON file.

## Setup

```bash
npm install
cp .env.example .env     # then fill in OPENLUX_API_KEY and SERPER_API_KEY
npm run check:openlux    # which Claude API features work through the OpenLux gateway
```

## Run it

```bash
npm run pipeline -- --dry-run          # collect + keyword filter only: no AI calls, nothing saved
npm run pipeline -- --limit 10         # full run, at most 10 items sent to AI
npm run pipeline -- --limit 10 --state FL
npm run pipeline -- --dry-run --since 30   # one-time backfill preview: past 30 days
npm run pipeline -- --since 30 --limit 400 --yes
npm run pipeline -- --recheck --dry-run      # Watchlist re-check preview: one search per Watchlist case
npm run pipeline -- --recheck --limit 10
npm run dev                            # review UI at http://localhost:3000
```

`--since <days>` looks back further than the usual past day: Serper's week/month window, extra
result pages for searches that fill a page, and its own search cap (`backfill_max_serper_calls`,
default 150, in `config/ai.json`). Daily runs keep the 40-search cap and run the broad queries first.

`--recheck` is the Watchlist re-check (scheduled every other Monday): instead of the daily queries, it searches
`"<suspect>" (sentenced OR guilty OR plea OR verdict) <state>` once per Watchlist case (every state,
longest-unchecked first; cap `recheck_max_serper_calls`, window `recheck_since_days`). New articles go
through the same pipeline and join the case they were searched for when the name matches and the state,
victim and crime date don't contradict it, so a sentencing article moves the case to Ready.

The pipeline prints how many items will go to AI and the estimated cost before any AI call,
then saves to the store and writes `out/cases-YYYY-MM-DD.csv` (sorted by score).
A `--limit` above 100 needs `--yes`.

| Data mode | Store | What you see |
|---|---|---|
| `DATA_MODE=live` (default) | Supabase (or `.data/live.json` with `STORE=file`, or when Supabase isn't set) | Real cases, filled only by `npm run pipeline` |
| `DATA_MODE=demo` | `.data/demo.json` | The invented mock cases, the demo banner, "Run weekly re-check" and "Reset demo" |

## Database (Supabase)

Five tables mirror the store: `cases`, `items`, `runs` (one row per id, the object as `jsonb`),
`audit_log` and `blocked_keys` (append-only). Row Level Security is on with no policies, so the
publishable key reads nothing; the server uses `SUPABASE_SECRET_KEY`. A write sends only the rows
that changed since the read, so the pipeline and the review app don't undo each other's work.

```bash
npm run db:migrate            # create/upgrade tables from supabase/migrations/ (needs CaseFinderDBPass)
npm run db:import             # one-time copy of .data/live.json, then checks the copy is identical
npm run db:timing             # how long each table takes to read
```

`.data/live.json` is no longer written while Supabase is set; it stays as the pre-import backup.

## Sign-in

The app asks only for the **team passcode** (`APP_PASSCODE` in `.env`, or in the host's settings). Without a valid session, pages redirect to `/login` and API routes answer 401 (`src/proxy.ts`); reviewer actions and the CSV export check the session themselves too. The session is a signed cookie for 30 days; changing the passcode signs everyone out. Changes are recorded in the audit log as made by "Team" (no per-person names). If `APP_PASSCODE` is not set, nobody can sign in. This is a stand-in for Supabase Auth (per-person accounts).

## Scheduled jobs (Vercel cron)

`vercel.json` schedules three routes, in **Amsterdam time**. Vercel runs crons on the production deployment only.

| Route | When (Amsterdam) | What it does |
|---|---|---|
| `/api/cron/collect` | Daily 06:00 | The daily pipeline: search, feeds, AI, merge, hooks |
| `/api/cron/recheck` | Every other Monday 07:00 | Re-check of every Watchlist case |
| `/api/cron/digest` | Every other Monday 08:00 | Telegram digest of new Ready cases |

Vercel cron only knows UTC, and Amsterdam is UTC+1 in winter and UTC+2 in summer. So each job is listed
twice in `vercel.json`, at both UTC hours, with `?hour=6` (the Amsterdam hour it should run). The call whose
Amsterdam hour does not match answers 200 and does nothing, so exactly one runs, all year. To move a job,
change the `?hour=` value and both UTC hours (Amsterdam hour − 1 and − 2). Calls without `?hour` (e.g.
`npm run cron`) always run.

- Each route answers 401 unless the request carries `Authorization: Bearer <CRON_SECRET>`, which Vercel sends when `CRON_SECRET` is set in the project's environment variables. The sign-in proxy does not cover `/api/cron/`.
- Same caps as a manual run (`config/ai.json`): `default_limit` items to AI, `serper_max_calls_per_run` or `recheck_max_serper_calls` searches. A run stops sending new items to AI after `cron_time_budget_seconds`, so it ends inside Vercel's 800-second limit (Pro plan); items not reached are left for a later run.
- The spec's separate "process" job existed to hand items to the Batches API, which the AI gateway does not offer, so `collect` does both.
- Each run writes `job_started` / `job_finished` audit entries. They act as a lock (a second call while one runs is skipped) and skip a real run that comes too soon after a successful one (`cron_min_gap_hours` in `config/ai.json`: 6 hours for collect, 240 hours for re-check and digest). The re-check and digest are listed every Monday; the 240-hour gap makes every other Monday run, so they run every 2 weeks, counted from the run on 2026-12-07. A failed run does not count, so the next Monday tries again. The Watchlist's "Next re-check" column shows the coming run date.
- A failed run (an error, or the AI unavailable, e.g. no credit left) posts a short alert to the team's Telegram chat.
- `npm run cron -- collect|recheck|digest [--dry] [--limit 10] [--url …]` calls a route the way Vercel does, to test it locally (`npm run dev`) or run it by hand. `--dry`: no AI calls and nothing saved (collect/recheck still use Serper searches); the digest is built but not sent.

## Other commands

| Command | What it does |
|---|---|
| `npm test` | Unit tests (`node:test` via tsx; no real API calls) |
| `npm run build-calibration-set -- [--dry-run] [--force]` | Builds `calibration_set.csv` from the reference channel in `config/calibration.json`: NexLev video list and transcripts (`NEXLEV_API_KEY`), top and bottom 50 by relative views, Haiku names each case. Juvenile names are withheld |
| `npm run calibrate -- [--dry-run] [--yes]` | Scores `calibration_set.csv` (top vs bottom videos): finds each case with a Serper web search, runs the pipeline in memory, and reports medians and AUC (all, without juvenile, case found, name matches). Writes `out/calibration-DATE.csv` |
| `npm run signal-report -- [--subset found\|matched\|all] [--try key=points,...]` | From the latest `out/calibration-*.csv`: how often each signal appears in top vs bottom videos, the AUC with each weight set to 0, and the AUC a proposed weight set would give. Changes nothing |
| `npm run query-report` | Per Serper query: results, items stored, % the AI found relevant, cases scoring ≥ 40 |
| `npm run check-evidence` | Every fact that needs a quote has one with a link; re-checks 10 random quotes against the live article (`--sample`, `--seed`, `--no-fetch`) |
| `npm run make-label-sheet` | Writes `out/labeling/label-sheet.csv` (50 AI-read articles) and `HOW-TO-LABEL.md` for a person to check |
| `npm run label-sheet:xlsx` | Turns `label-sheet.csv` into `label-sheet.xlsx` for an outside checker: a "Start here" tab, article links, dropdown answers and a Done column. No AI calls |
| `npm run score-labels` | Agreement between the AI and the filled label sheet (`.xlsx` if present, else `.csv`), per field and overall, with every disagreement |
| `npm run merge-duplicates -- [--apply]` | Finds stored cases that are the same case (merge rules below) and lists them; `--apply` merges them, logged in the audit log and undoable in the app. Also lists possible duplicates for a person |
| `npm run check-feeds -- [--candidates file.json]` | Checks every agency feed (or candidate agencies) the way the pipeline reads them: robots.txt, HTTP status, valid RSS, newest item, how many items mention a killing. Writes `out/feed-check-DATE.json`. No AI calls |
| `npm run digest -- [--send] [--find-chat]` | Telegram digest (scheduled every other Monday): Ready cases scoring at least `thresholds.digest` (config/scoring.json) that no earlier digest listed, each with score, suspect (Accused if not convicted), city and state, then the hook and a link (`APP_URL`). Prints only, unless `--send` (needs `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`; each send is logged as `digest_sent` with the case IDs). `--find-chat` lists the chats the bot has seen, to find the chat ID |
| `npm run check-rules` | No article text stored, juvenile/acquitted rules, audit-log coverage |
| `npx tsx scripts/check-pipeline.ts` | Runs the mock pipeline in memory |

## How the workflow maps to the code

| Stage | File | Notes |
|---|---|---|
| 1. Collect | `src/lib/collect/` | Serper Google News (main), Google News RSS (only if Serper fails), prosecutor and police/sheriff RSS feeds (`config/agencies.json`) |
| Dedupe | `src/lib/collect/url.ts` | Hash of the normalized URL; syndicated copies (same title + date) are logged and dropped |
| 2. Keyword prefilter | `src/lib/pipeline/prefilter.ts` | On title + snippet before fetching, and again on the full text |
| Fetch text | `src/lib/collect/fetch-article.ts` | robots.txt, 1 request/second per domain, Readability. Text is never stored |
| 3. Relevance filter | `src/lib/ai/relevance.ts` | Claude Haiku 5.5 |
| 4. Extract | `src/lib/ai/extract.ts` | Claude Sonnet 5.5, schema in `case-schema.ts`, prompts in `prompts.ts` |
| 5. Verify quotes | `src/lib/pipeline/verify-quotes.ts` | Quotes must appear verbatim, or the field is reset to unknown |
| 6. Merge | `src/lib/pipeline/merge.ts` | Same suspect (similar name, or same first + last name; Jr./Sr. never match) and nothing contradicting (state, named victims, crime date; a missing state is not a contradiction), plus a matching victim or crime date, or an identical full name with articles within 90 days. Source priority for conflicting facts |
| 7. Gates | `src/lib/pipeline/gates.ts` | 7 hard gates; unknown → "To verify" |
| 8. Score | `src/lib/pipeline/score.ts` | All points from `config/` |
| 9. Hook | `src/lib/ai/hook.ts` | Claude Haiku 5.5; the template in `pipeline/hook.ts` is the fallback |
| 10. Route | `src/lib/pipeline/evaluate.ts` | Ready / Watchlist / Archive, date flags |

Gates, scores and lists are **computed on read**, so config changes apply immediately.
The AI call layer (`src/lib/ai/client.ts`) logs tokens and estimated cost per call; the
Pipeline log page shows them per run.

## Config (no code changes needed)

| File | Holds |
|---|---|
| `config/scoring.json`, `config/states.json` | Weights, thresholds (Ready/Watchlist cut-offs and the digest cut-off), active states |
| `config/ai.json` | Models, effort, max tokens, gateway features, prices, Serper call cap, concurrency, the scheduled run's time budget and the minimum gap between scheduled runs |
| `config/queries.json` | Serper queries (× each active state): `serper_broad` (run first, volume) and `serper_precise` |
| `config/agencies.json` | Prosecutor and police/sheriff press-release feeds; `_no_feed` lists offices checked without a usable feed |
| `config/review.json` | Reject reasons and the second-pass checklist |

## Not built yet (phase 2+)

Per-person login (Supabase Auth; a shared passcode is used for now), the Vercel deployment itself (the cron routes are built; they run once deployed), CourtListener, the YouTube coverage check,
Firecrawl, and Message Batches (OpenLux does not offer the Batches endpoint).

The full spec is in `../case-finder-build-prompt.md`.
