// Runs the live pipeline by hand: collect → dedupe → prefilter → fetch text → relevance → extract →
// verify quotes → (juvenile / acquittal rules) → merge → save → hooks → CSV.
// The same steps run on a schedule through /api/cron/collect and /api/cron/recheck (src/lib/jobs/pipeline.ts).
//
// Usage:  npm run pipeline -- [--limit 10] [--state FL] [--since 30] [--recheck] [--dry-run] [--yes]
//   --limit n   max items sent to AI (default from config/ai.json)
//   --state XX  one state only (default: the active states in config/states.json; a re-check
//               covers every Watchlist case, whatever its state, unless --state is given)
//   --since n   one-time backfill: look back n days instead of 1 (Serper tbs week/month, extra
//               result pages, cap "backfill_max_serper_calls" instead of "serper_max_calls_per_run")
//   --recheck   weekly re-check instead of the daily collection: one search per Watchlist case for
//               sentencing/verdict news (cap "recheck_max_serper_calls", window "recheck_since_days"
//               or --since). New items merge into their case, so a sentenced case moves to Ready.
//   --dry-run   collect and prefilter only: no AI calls, nothing saved
//   --yes       needed when --limit is above "confirm_above_items" in config/ai.json
//
// Writes the live store (Supabase, or .data/live.json) and out/cases-YYYY-MM-DD.csv. Never stores article text.
import { promises as fs } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { US_STATES } from "../src/lib/collect/us-states";
import { aiConfig, statesConfig } from "../src/lib/config";
import { casesToCsv } from "../src/lib/csv";
import { runLivePipeline } from "../src/lib/jobs/pipeline";
import { evaluateCase } from "../src/lib/pipeline/evaluate";
import { readStore } from "../src/lib/store";

const cfg = aiConfig;

function parseFlags() {
  const { values } = parseArgs({
    options: {
      limit: { type: "string" },
      state: { type: "string" },
      since: { type: "string" },
      recheck: { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
      yes: { type: "boolean", default: false },
    },
  });
  const limit = values.limit === undefined ? cfg.default_limit : Number(values.limit);
  if (!Number.isInteger(limit) || limit < 0) throw new Error("--limit must be a whole number");
  const recheck = values.recheck;
  const since = values.since === undefined ? (recheck ? cfg.recheck_since_days : 1) : Number(values.since);
  if (!Number.isInteger(since) || since < 1 || since > 365) throw new Error("--since must be a whole number of days, 1–365");
  const state = values.state?.toUpperCase();
  if (state && !US_STATES[state]) throw new Error(`Unknown state "${values.state}"`);
  return { limit, since, recheck, states: state ? [state] : statesConfig.active, onlyState: state ?? null, dryRun: values["dry-run"], yes: values.yes };
}

async function main() {
  const flags = parseFlags();
  if (flags.limit > cfg.confirm_above_items && !flags.yes) {
    throw new Error(
      `--limit ${flags.limit} would send more than ${cfg.confirm_above_items} items to AI. Re-run with --yes to confirm.`,
    );
  }
  const result = await runLivePipeline(flags, (line) => console.log(line));
  if (!result.run) return; // dry run

  // ---- CSV of all live cases, sorted by score ----
  const final = await readStore("live", ["cases", "items"]);
  const evaluated = final.cases.map((c) => evaluateCase(c)).sort((a, b) => b.score - a.score);
  const urls = new Map(final.items.map((i) => [i.id, i.url]));
  const appUrl = process.env.APP_URL || "http://localhost:3000";
  const now = new Date();
  const localDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const csvPath = path.join(process.cwd(), "out", `cases-${localDate}.csv`);
  await fs.mkdir(path.dirname(csvPath), { recursive: true });
  await fs.writeFile(
    csvPath,
    casesToCsv(evaluated, (id) => `${appUrl}/cases/${id}`, (c) => c.record.item_ids.map((i) => urls.get(i)).filter((u): u is string => !!u)),
    "utf8",
  );
  console.log(`\nCSV: ${path.relative(process.cwd(), csvPath)} (${evaluated.length} cases)`);
  if (result.aiUnavailable) {
    console.error(`\nAI unavailable: ${result.aiUnavailable}`);
    process.exitCode = 2;
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
