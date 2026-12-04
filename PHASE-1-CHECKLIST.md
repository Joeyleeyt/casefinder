# Phase 1 checklist: from "built" to "passed"

Hand this to Claude Code from inside the `case-finder` folder: "Work through PHASE-1-CHECKLIST.md".

Phase 1 is **built**. These are the tests it still has to **pass** to prove the ranking works. Work through the sections in order, tick each box as it passes, and fill in the **Result** lines. Stop where a step says "stop".

**Rules for the whole checklist**
- Read `PHASE-1-PROMPT.md`, `README.md` and `AGENTS.md` first. Everything in them still applies.
- Never print, log or commit the keys in `.env`.
- **Ask me before:**
  - any run that sends more than 100 items to AI
  - any run that uses more than 150 Serper searches
- Show the dry-run numbers and the estimated cost when you ask.
- Don't start Phase 2 (Supabase, Vercel, login, cron jobs, Telegram).
- Every new script gets an npm script, and the tests, lint, typecheck and build must still pass at the end.

> **Note (2026-12-03):** GDELT was dropped by decision on 2026-12-03 ("Serper is enough") and its collector was deleted before this checklist was started. The GDELT parts of 1.2, 1.3 and 1.4 are marked **N/A**.

---

## 1. More volume (the searches are too narrow)

The current Serper queries in `config/queries.json` are long phrases in quotes, so a day brings in about 17 items. Keep them, because they find the best-fitting cases, and add broad queries next to them.

- [x] **1.1 Add broad Serper queries.** Split `serper` into `serper_precise` (the current list) and `serper_broad` (new). Starting set for `serper_broad`, each combined with the state name:
  - `"sentenced to life" murder`
  - `"convicted of murder"`
  - `"found guilty" murder`
  - `"pleaded guilty" murder`
  - `"charged with murder"`
  - `"second-degree murder" sentenced`
  - `"first-degree murder" sentenced`
  - `murder trial verdict`

  Keep the 40-search cap per run, and run the broad queries first.
- [x] **1.2 Add a `--since <days>` flag** to `run-pipeline.ts`, for a one-time backfill:
  - Serper: use the matching `tbs` value (`qdr:w` for 7 days, `qdr:m` for 30), and fetch extra result pages only if Serper's docs show how.
  - GDELT: use the matching `timespan`. **N/A: GDELT dropped.**
  - A separate cap applies to backfill searches: `backfill_max_serper_calls` in `config/ai.json`, default 150.
- [x] ~~**1.3 Add a GDELT on/off switch** in config (`sources.gdelt.enabled`, default `true`). When GDELT returns 429, skip it for the rest of the run (it already continues; also stop it from retrying every query).~~ **N/A: GDELT dropped.**
- [x] **1.4 Dry run for one day:** `npm run pipeline -- --dry-run`.
  Target: **at least 50 unique items** after dedupe and prefilter (today about 17).
  Result: **109** items (Serper 109, GDELT N/A, prosecutor feeds 0: its 3 items were already stored). 266 raw Serper results from 40 searches; 14 already stored, 7 syndicated duplicates, 64 dropped by the prefilter. **Passes (≥ 50).**
- [x] **1.5 Dry run for 30 days:** `npm run pipeline -- --dry-run --since 30`. Report the item count and the estimated AI cost, then **stop and ask me** before the real run.
  Result: **413** items (Serper 409, prosecutor feeds 4), est. AI cost **$1.2565** upper bound for all 413 (about $0.79 at run-2’s actual $1.91 per 1,000), Serper searches used **112** of 150. Waiting for OK before 1.6.
- [x] **1.6 Real backfill run**, after my OK.
  Result:
  - items sent to AI: **310** (of 447 that passed the prefilter; 137 had no readable text: paywall, 403 block or too short)
  - relevant: **93.5 %** (290 of 310)
  - new cases: **200** (Ready **4** / Watchlist **8** / Archive **188**), plus 87 articles merged into existing cases and 3 acquitted cases reduced to blocking keys
  - actual cost: **$0.4488** (relevance $0.0096, extraction $0.4376, hooks $0.0016; 800 AI calls)
  - cost per 1,000 items: **$1.45**
  - Serper searches: 117 of 150
- [x] **1.7 Query quality.** For each query, report the items collected, how many passed the AI relevance check, and how many became cases scoring ≥ 40. Drop or reword any broad query where under 10% of its items are relevant, and say which ones you changed.

  Result (`npm run query-report`; run-3; "AI-checked" excludes items with no readable text):

  | Query | Group | Raw results | AI-checked | Relevant | Cases ≥ 40 |
  |---|---|---|---|---|---|
  | "sentenced to life" murder | broad | 92 | 42 | 88% | 0 |
  | "convicted of murder" | broad | 55 | 15 | 93% | 1 |
  | "found guilty" murder | broad | 110 | 37 | 95% | 2 |
  | "pleaded guilty" murder | broad | 100 | 41 | 93% | 1 |
  | "charged with murder" | broad | 120 | 56 | 95% | 3 |
  | "second-degree murder" sentenced | broad | 76 | 32 | 88% | 1 |
  | "first-degree murder" sentenced | broad | 103 | 33 | 100% | 2 |
  | murder trial verdict | broad | 110 | 31 | 97% | 4 |
  | 7 precise queries (combined) | precise | 57 | 19 | 95% | 2 |
  | Prosecutor feeds | feed | – | 4 | 100% | 0 |

  **No query changed:** every broad query is 88–100% relevant, far above the 10% bar. The weak point is not relevance but
  how few cases reach 40 points (most articles don't mention the interview, cover story or evidence).

## 2. Evidence check: every fact has a real quote

- [x] **2.1 Write `scripts/check-evidence.ts`.** For every case in `.data/live.json`, every non-empty fact that needs a quote (see `REQUIRES_QUOTE` in `src/lib/facts.ts`) must have at least one quote with a source link.
  Target: **100%**.
  Result: **1,039 / 1,039** fields have a quote with a source link (100%) across 207 cases. No failures. (`npm run check-evidence`)
- [x] **2.2 Re-verify a sample.** Pick 10 random quotes, fetch their articles again, and confirm the quote appears word for word, after the same normalization as `verify-quotes.ts`. Pages that have changed or gone offline don't count as failures, but list them.
  Result: **10 / 10** found word for word (seed 1). No pages offline.

## 3. Accuracy check: does the AI read articles correctly? (needs people)

Target: **at least 90% agreement** between the AI and a person on these fields:

| Field | What the person checks |
|---|---|
| `crime_type` | Homicide, attempted murder, or other |
| `status` | Charged, trial, convicted, sentenced, appeal pending, acquitted/dismissed, or unknown |
| `suspect_interviewed` | Did the suspect talk to police? (yes / no / unknown) |
| `invoked_counsel` | Did they ask for a lawyer or refuse to talk? (yes / no / unknown) |
| `charged_as_adult` | Only relevant when the suspect is under 18 (yes / no / unknown) |

- [x] **3.1 Write `scripts/make-label-sheet.ts`.** It picks **50 items** the AI marked relevant, mixed across states and sources, and writes `out/labeling/label-sheet.csv`. Columns:
  - item ID and article link
  - suspect name
  - for each field above: the AI's value, plus an empty `correct_<field>` column for the person
  - a `notes` column

  Add a short `out/labeling/HOW-TO-LABEL.md`:
  - Read the article.
  - For each field, write the correct value, using only what the article says.
  - "unknown" means the article doesn't say. It is not the same as "no".
  - Leave a `correct_` cell empty only if you agree with the AI value.
- [x] **3.2 Write `scripts/score-labels.ts`.** It reads the filled sheet and reports agreement per field and overall. It lists every disagreement with its link. It treats an empty `correct_` cell as agreement.
- [x] **3.3 Stop here and tell me the sheet is ready.** Ready: `out/labeling/label-sheet.csv` (50 rows: OH 14, FL 13, TX 12, WA 11; 45 news, 5 prosecutor feed) + `HOW-TO-LABEL.md`. A person fills it in; that's step B2 below. For the VA: `out/labeling/label-sheet.xlsx` (`npm run label-sheet:xlsx`), the same 50 rows with instructions built in; `score-labels` reads it back directly.
- [ ] **3.4 After the sheet is filled:** run `score-labels.ts`.
  Result (waiting for B2): overall ______ %. Per field: crime_type ___, status ___, suspect_interviewed ___, invoked_counsel ___, charged_as_adult ___
- [ ] **3.5 If a field is under 90%:**
  - Look at the disagreements.
  - Propose prompt changes in `src/lib/ai/prompts.ts` and show me the diff before applying it.
  - Re-run extraction on the 50 items only, and score again.
  - Report before vs. after.

## 4. Calibration: does a high score mean a good video? (needs the CSV)

- [x] **4.1 Check that `calibration_set.csv` exists** in this folder. If it doesn't, **stop this section** and say so.
  Result (2026-12-03): first check: not found. Then built with `npm run build-calibration-set` from Red Thread Interrogations (NexLev video list and transcripts, Haiku names the case). **Found.**
- [x] **4.2 Validate the file:** 100 rows (50 top, 50 bottom), with video ID, title, views, upload date and length. Report any missing or broken rows.
  Result: 100 rows, 50 top and 50 bottom, no missing or broken rows. Picked from 239 eligible videos (≥ 20 min, ≥ 90 days old) by views relative to the 10 uploads on each side. Median views: top 1.1M, bottom 130K. All 100 have a case query (confidence: high 66, medium 33, low 1). 11 are juvenile cases (name withheld, searched by victim). Upload dates are approximate (NexLev gives "N months ago"). Names come from auto-captions, so some are misspelled.
- [x] **4.3 Dry run of `scripts/calibrate.ts`:** how many videos it can match to a case, the Serper searches needed, and the estimated AI cost. **Ask me before the real run** if it is over the limits above.
  Result: 100 of 100 videos have a case query; 100 Serper searches; up to 300 items to AI, est. ≤ $0.97. Over the 100-item limit, so **asked before the real run**.
- [x] **4.4 Real run.** (approved by the user: 300 items; per-video file `out/calibration-2026-12-03.csv`)
  - Result: matched **93 / 100** videos (a case was extracted); for 65 the suspect name also matches the video. No readable article for 7 (4 top, 3 bottom): "Dumbest Killer Duo Doesn't Realize They Got Caught On Camera", "Wife Thinks She Got Away With Killing Her Husband", "Killer Duo Thinks They Got Away With Murder", "Husband Realizes His Wife Just Murdered His Parents", "Entitled Killer Realizes She's Never Going Home", "Killer Karen Thinks She Just Got Away With Murder", "17-Year-Old Hires Hitman To Kill His Stepsister". Cases are found with a Serper **web** search: the news index has almost nothing on cases from before ~2024.
  - Result: top-group median score **25**, bottom-group median **10** (case found: 30 vs 20)
  - Result: **AUC 0.588** on all 100 (0.589 without juvenile cases, **0.606** where a case was found, 0.582 where the name matches). **Below the 0.70 target.**
  - Also: 16 of 46 top cases would reach Ready/Watchlist, against 9 of 47 bottom cases. Top video #1 ("Wife Ordered A Hitman…", murder-for-hire, no one died) fails the Crime gate.
  - **Boss decisions (2026-12-03):** Red Thread Interrogations **is** the reference channel, so these results count. At first the weights stayed; in a follow-up the boss chose **option A**, so the proposal below is **applied** (cover_story 25 → 10, spree_or_chase −15 → 0; AUC 0.588 → 0.623 on all videos, 0.606 → 0.645 where a case was found). Live lists: Ready 5 → 5, Watchlist 8 → 6 of 207 cases. On 2026-12-04 the boss asked for more cases ("35… let's try that first"), so the list cut-off (`thresholds.review` in `config/scoring.json`) went **40 → 30**: Ready 20, Watchlist 15 (35 of 207). The 70% ranking target itself is unchanged; the boss hasn't said whether to lower it. Murder-for-hire plots where no one died now pass the Crime gate (new crime type `murder_for_hire`). Under-18 suspects with unknown adult status stay "to verify", and all US states stay in.
- [x] **4.5 Signal report.** (`npm run signal-report`; cases found, 46 top / 47 bottom)
  - Help (more common in top): female suspect 46% vs 30%, partner or love rival 41% vs 30%, digital trail 30% vs 19%; the penalties "caught at scene" (0% vs 15%) and "very old victim" (0% vs 6%) are only in the bottom group.
  - Hurt: **cover story** (the largest weight, 25) is in 15% of top vs 21% of bottom; AUC rises to 0.651 if it is 0. The "spree or chase" penalty is more common in top (7% vs 4%).
  - Proposed, then **applied 2026-12-03 at the boss's request (option A)**: cover_story 25 → 10, spree_or_chase −15 → 0. AUC 0.606 → 0.645 (all videos 0.588 → 0.623). The strongest tuning tried (cover_story 0, female suspect 25, digital trail 20, partner 15) reaches only 0.674.
  - **Overfitting warning:** each signal appears in only a handful of these 93 videos (e.g. cover story: 7 top, 10 bottom), and the weights were tried on the same videos they're scored on. Even tuned this way, the AUC stays under 0.70, so weights alone won't reach it. Likely reasons: news articles rarely report what the interview shows (about 5 of 9 positive signals known per case), and the channel's views follow the title and package (teen killers, "instant karma") more than case facts. For each scoring signal and penalty, show how often it appears in top videos vs. bottom videos. If the AUC is under 0.70, propose weight changes in `config/scoring.json` that would raise it, but **don't apply them**. Show them to me first, and warn if the change only fits these 100 videos (overfitting).

## 5. Rules and safety checks

- [x] **5.1 Config check.** Change one weight in `config/scoring.json`, reload the app and re-export the CSV, and confirm the scores changed with no code change. Then put the weight back.
  Result: `positive.cover_story` 25 → 35 on the running app: 14 of 207 cases scored +10 in the CSV export, 1 moved list; no restart, no code change. Restored to 25 (file identical to before) and the export matched the original exactly.
- [x] **5.2 No full article text stored.** Scan `.data/live.json`: no excerpt is longer than 220 characters and no field holds article text beyond the quotes.
  Result: 631 excerpts, all ≤ 220 characters; no stored string over 600 characters; longest quote 288 characters. (`npm run check-rules`)
- [x] **5.3 "Accused" label.** Every case that isn't convicted shows "Accused" in the UI and in the CSV export. Check 3 cases by hand in the browser.
  Result: CSV: 101 not-convicted rows all "Accused", 106 convicted rows all "Convicted". Case pages for a charged, a trial and a status-unknown case all show "Accused" plus the "Not convicted" note; a sentenced case does not. Checked on the pages the running app serves, not by eye.
- [x] **5.4 Juvenile and acquitted rules.** Search the live store and the run logs: no minor's name appears, and acquitted or dismissed cases exist only as blocking keys.
  Result: **passes after a fix.** Juvenile-court and acquitted items used to keep their article URL (a slug often holds the name). They now keep only a one-way hash; 8 stored links were redacted. 5 juvenile items and 3 acquitted items hold no title, excerpt, extraction or readable link; 3 blocking keys hold only a hash, state, reason and date; run logs and duplicate lists hold no such headline. Open question: 5 cases name a suspect under 18 where the article doesn't say whether they are charged as an adult (spec: "to verify", so they are kept).
- [x] **5.5 Audit log.** Every extraction, score change and manual edit from this checklist's runs is in the audit log.
  Result: 294 extractions, 207 new-case score entries, 3 pipeline runs: all logged. No manual edits were made. The 5.1 weight test is not in the audit log: scores are computed on read from config, so a config change is not a per-case event.

## 6. Final checks

- [x] `npm test`, `npm run lint`, `npx tsc --noEmit` and `npm run build` all pass. (108 tests, 2026-12-04)
- [x] `README.md` lists the new commands: `--since`, `check-evidence`, `make-label-sheet`, `score-labels`.
- [x] The total spend for this checklist is reported: AI **$0.84**, Serper searches **378** (see the spend log).

---

## B. Steps for people (not Claude Code)

| # | Step | Who |
|---|---|---|
| B1 | ~~Provide `calibration_set.csv`~~ Built from Red Thread Interrogations via NexLev. **Done:** the boss confirmed it is the reference channel (2026-12-03) | Boss |
| B2 | Fill in `out/labeling/label-sheet.xlsx` (50 articles, about 1–2 hours) | The VA who handles FOIA requests |
| B3 | Check that the prices in `config/ai.json` match the OpenLux dashboard | You |
| B4 | Open the Ready list and check that the top 10 cases feel like the channel's kind of story | You / boss |

## Phase 1 passes when

| Test | Target | Result |
|---|---|---|
| Volume | ≥ 50 unique items per day (dry run) | **Pass**: 109 |
| Evidence | 100% of facts have a verified quote | **Pass**: 1,039/1,039; 10/10 re-verified |
| Accuracy | ≥ 90% agreement on 50 hand-labelled items | **Waiting** for B2 (sheet ready) |
| Ranking | AUC ≥ 0.70 on the calibration set | **Fail**: 0.588 (0.606 where a case was found) on the reference channel; 0.623 (0.645 where a case was found) after the boss's weight change (A) |
| Config | A weight change re-scores with no code change | **Pass** |
| Cost | Cost per 1,000 items reported | **Pass**: $1.45 |
| Rules | 5.2–5.5 all pass | **Pass** (after the link fix) |
| Code | Tests, lint, typecheck and build pass | **Pass** |

When everything is ticked, write a short report in plain language, with this table filled in, and stop.

## Spend log

| When | What | AI $ | Serper searches |
|---|---|---|---|
| 2026-12-03 | 1.4 dry run, 1 day | 0 | 40 |
| 2026-12-03 | 1.5 dry run, 30 days | 0 | 112 |
| 2026-12-03 | 1.6 backfill run-3 (310 items to AI) | 0.4488 | 117 |
| 2026-12-03 | Build calibration set (100 Haiku calls; 20 NexLev requests) | 0.0109 | 0 |
| 2026-12-03 | 4.4 calibration run (463 AI calls) + search probes and 1 stopped start | 0.3796 | 109 |
| | **Total** | **0.84** | **378** |
