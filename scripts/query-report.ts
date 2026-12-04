// Checklist 1.7: how well each Serper query works.
//
// Usage:  npm run query-report -- [--min-score 40] [--min-relevant 10]
//   Per query: raw results collected (all runs, before dedupe), new items stored, items the AI
//   checked, how many it judged relevant, and cases scoring >= --min-score.
//   Flags broad queries where under --min-relevant % of AI-checked items were relevant.
//   Only runs from 2026-12-03 on record which query found an item.
import { parseArgs } from "node:util";
import { queriesConfig } from "../src/lib/config";
import { evaluateCase } from "../src/lib/pipeline/evaluate";
import { readStore } from "../src/lib/store";
import type { RunLogEntry } from "../src/lib/types";

const { values } = parseArgs({
  options: { "min-score": { type: "string", default: "40" }, "min-relevant": { type: "string", default: "10" } },
});
const minScore = Number(values["min-score"]);
const minRelevant = Number(values["min-relevant"]) / 100;

const CHECKED: RunLogEntry["outcome"][] = ["dropped_relevance", "new_case", "merged", "dropped_gate_juvenile", "blocked_acquitted"];

async function main() {
  const store = await readStore("live");
  const outcome = new Map<string, RunLogEntry["outcome"]>();
  const raw: Record<string, number> = {};
  for (const run of store.runs) {
    for (const e of run.log) outcome.set(e.item_id, e.outcome);
    for (const [q, n] of Object.entries(run.collect?.by_query ?? {})) raw[q] = (raw[q] ?? 0) + n;
  }
  const scores = new Map(store.cases.map((c) => [c.id, evaluateCase(c).score]));

  const groupOf = (q: string) => (queriesConfig.serper_broad.includes(q) ? "broad" : queriesConfig.serper_precise.includes(q) ? "precise" : "old");
  const keys = [...queriesConfig.serper_broad, ...queriesConfig.serper_precise, "(prosecutor feeds)"];
  const rows = keys.map((q) => {
    const items = store.items.filter((i) => (q === "(prosecutor feeds)" ? i.source_type === "prosecutor" && i.collector === "agency" : i.found_by === q));
    const ids = new Set(items.map((i) => i.id));
    const checked = items.filter((i) => CHECKED.includes(outcome.get(i.id)!));
    const relevant = checked.filter((i) => outcome.get(i.id) !== "dropped_relevance");
    const good = store.cases.filter((c) => c.item_ids.some((id) => ids.has(id)) && (scores.get(c.id) ?? 0) >= minScore);
    return { q, group: q.startsWith("(") ? "feed" : groupOf(q), raw: raw[q] ?? null, stored: items.length, checked: checked.length, relevant: relevant.length, good: good.length };
  });

  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "–");
  console.log(`Query quality (cases counted at score ≥ ${minScore}; a case found by several queries counts for each)\n`);
  console.log(`${"group".padEnd(8)}${"raw".padStart(6)}${"stored".padStart(8)}${"AI-checked".padStart(12)}${"relevant".padStart(10)}${"rel %".padStart(7)}${"cases≥" + minScore}  query`);
  for (const r of rows) {
    const low = r.group === "broad" && r.checked >= 5 && r.relevant / r.checked < minRelevant;
    console.log(
      `${r.group.padEnd(8)}${String(r.raw ?? "–").padStart(6)}${String(r.stored).padStart(8)}${String(r.checked).padStart(12)}${String(r.relevant).padStart(10)}${pct(r.relevant, r.checked).padStart(7)}${String(r.good).padStart(9)}  ${r.q}${low ? "   ← under " + values["min-relevant"] + "% relevant" : ""}`,
    );
  }
  const untracked = store.items.filter((i) => !i.found_by && i.collector === "serper").length;
  if (untracked) console.log(`\n${untracked} Serper item(s) from older runs have no query recorded and are not counted.`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
