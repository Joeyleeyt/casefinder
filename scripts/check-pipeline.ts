// Runs the mock pipeline in memory and prints where each case lands. Usage: npx tsx scripts/check-pipeline.ts
import { mockBatch, runPipeline } from "../src/lib/pipeline/run";
import { evaluateCase } from "../src/lib/pipeline/evaluate";
import type { Store } from "../src/lib/types";

async function main() {
  const store: Store = { version: 1, cases: [], items: [], runs: [], audit_log: [], blocked_keys: [] };
  const run = await runPipeline(store, mockBatch("initial"));
  for (const e of run.log) console.log(`${e.outcome.padEnd(22)} ${e.title}${e.quote_problems.length ? "  ⚠ " + e.quote_problems.join(" | ") : ""}`);
  const show = () => {
    for (const c of store.cases.map((r) => evaluateCase(r)).sort((a, b) => b.score - a.score))
      console.log(`${c.list.padEnd(9)} ${String(c.score).padStart(3)} ${c.bucket.padEnd(9)} ${c.signals_known}/${c.signals_total}  ${c.primary_suspect?.name}  | ${c.hook}${c.archived_why ? "  | " + c.archived_why : ""}${c.date_flags.length ? "  | " + c.date_flags.join("; ") : ""}`);
  };
  console.log("\n--- cases ---"); show();
  await runPipeline(store, mockBatch("recheck"));
  console.log("\n--- after weekly re-check ---"); show();
}
main();
