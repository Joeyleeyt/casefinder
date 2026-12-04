// Checklist 2.1 + 2.2: every fact that needs a quote has one, and a sample of quotes still
// appears word for word in the article.
//
// Usage:  npm run check-evidence -- [--sample 10] [--seed 1] [--no-fetch]
//   --sample n   quotes to re-verify against the live article (default 10; 0 = skip)
//   --seed n     random seed for the sample (default 1), so a re-run checks the same quotes
//   --no-fetch   only the coverage check (2.1), no network
//
// Reads the live store only (Supabase, or .data/live.json). Manual overrides are entered by a person and need no quote.
// Exit code 1 when a field is missing a quote or a sampled quote is not found.
import { parseArgs } from "node:util";
import { ArticleFetcher } from "../src/lib/collect/fetch-article";
import { DomainLimiter } from "../src/lib/collect/http";
import { REQUIRES_QUOTE, isKnownValue } from "../src/lib/facts";
import { normalizeForMatch } from "../src/lib/pipeline/verify-quotes";
import { seededRandom, shuffled } from "../src/lib/random";
import { readStore } from "../src/lib/store";
import type { FieldEvidence } from "../src/lib/types";

const { values } = parseArgs({
  options: {
    sample: { type: "string", default: "10" },
    seed: { type: "string", default: "1" },
    "no-fetch": { type: "boolean", default: false },
  },
});
const sampleSize = Number(values.sample);
const seed = Number(values.seed);

async function main() {
  const store = await readStore("live");
  const itemsById = new Map(store.items.map((i) => [i.id, i]));

  // ---- 2.1 Coverage ----
  let needed = 0;
  let covered = 0;
  let overridden = 0;
  const failures: string[] = [];
  const allQuotes: { case_id: string; ev: FieldEvidence }[] = [];
  for (const c of store.cases) {
    for (const field of REQUIRES_QUOTE) {
      if (c.overrides[field]) {
        overridden++;
        continue;
      }
      if (!isKnownValue(c.facts[field])) continue;
      needed++;
      const evs = (c.evidence[field] ?? []).filter((e) => e.quote.trim() && e.url);
      if (evs.length) covered++;
      else failures.push(`${c.id}: "${field}" = ${JSON.stringify(c.facts[field])} has no quote with a source link`);
    }
    for (const evs of Object.values(c.evidence)) for (const ev of evs ?? []) allQuotes.push({ case_id: c.id, ev });
  }
  console.log(`2.1 Evidence coverage: ${covered} / ${needed} fields have a quote with a source link (${pct(covered, needed)}) across ${store.cases.length} cases.`);
  if (overridden) console.log(`    ${overridden} field(s) set by a person (manual override) were not counted.`);
  for (const f of failures) console.log(`    MISSING  ${f}`);

  // ---- 2.2 Re-verify a sample against the live article ----
  if (values["no-fetch"] || sampleSize <= 0) {
    process.exitCode = failures.length ? 1 : 0;
    return;
  }
  const sample = shuffled(allQuotes, seededRandom(seed)).slice(0, sampleSize);
  const fetcher = new ArticleFetcher({ limiter: new DomainLimiter(1000), timeoutMs: 15_000, minChars: 400 });
  let found = 0;
  let notFound = 0;
  const unavailable: string[] = [];
  console.log(`\n2.2 Re-verifying ${sample.length} random quotes (seed ${seed}) against the live articles…`);
  for (const { case_id, ev } of sample) {
    const r = await fetcher.fetch(ev.url);
    if (!r.ok) {
      unavailable.push(`${ev.url} (${r.reason})`);
      console.log(`    UNAVAILABLE  ${case_id} ${ev.field}: ${ev.url} (${r.reason})`);
      continue;
    }
    // The pipeline checked quotes against "title + article text", so the title counts too.
    const title = itemsById.get(ev.item_id)?.title ?? "";
    const hay = normalizeForMatch(`${title}\n\n${r.text}`);
    if (hay.includes(normalizeForMatch(ev.quote))) {
      found++;
      console.log(`    FOUND        ${case_id} ${ev.field}: "${ev.quote.slice(0, 80)}"`);
    } else {
      notFound++;
      console.log(`    NOT FOUND    ${case_id} ${ev.field}: "${ev.quote.slice(0, 80)}" in ${ev.url}`);
    }
  }
  const checked = found + notFound;
  console.log(`\n    Result: ${found} / ${checked} found word for word${unavailable.length ? `; ${unavailable.length} page(s) unavailable (not counted as failures)` : ""}.`);
  process.exitCode = failures.length || notFound ? 1 : 0;
}

const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(1)}%` : "n/a");

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
