// Runs the live pipeline: collect → dedupe → prefilter → fetch text → relevance → extract →
// verify quotes → (juvenile / acquittal rules) → merge → save → hooks → CSV.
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
import { AiSession, AiUnavailableError, NeedsReviewError } from "../src/lib/ai/client";
import { makeExtractor } from "../src/lib/ai/extract";
import { hookFactsKey, makeHookWriter } from "../src/lib/ai/hook";
import { EXTRACT_SYSTEM, HOOK_SYSTEM, RELEVANCE_SYSTEM } from "../src/lib/ai/prompts";
import { makeRelevanceFilter } from "../src/lib/ai/relevance";
import { collectAgencyFeeds } from "../src/lib/collect/agency-feeds";
import { ArticleFetcher } from "../src/lib/collect/fetch-article";
import { DomainLimiter, hostOf, mapLimit } from "../src/lib/collect/http";
import { collectNews } from "../src/lib/collect/news";
import type { CollectedItem } from "../src/lib/collect/types";
import { REDACTED_URL_PREFIX, dedupe, redactedUrl, urlHash } from "../src/lib/collect/url";
import { US_STATES } from "../src/lib/collect/us-states";
import { agenciesConfig, aiConfig, priceFor, queriesConfig, statesConfig } from "../src/lib/config";
import { casesToCsv } from "../src/lib/csv";
import { applyOverrides, evaluateCase } from "../src/lib/pipeline/evaluate";
import { prefilter } from "../src/lib/pipeline/prefilter";
import { collectRecheck, recheckTargets } from "../src/lib/pipeline/recheck";
import { analyzeItems, applyAnalyses, mentionsJuvenile, type PipelineInput } from "../src/lib/pipeline/run";
import { mutateStore, readStore, storeBackend } from "../src/lib/store";
import type { Collector, CollectStats, Item, Run } from "../src/lib/types";

const cfg = aiConfig;
const tok = (chars: number) => Math.ceil(chars / 4); // rough: ~4 characters per token
const usd = (n: number) => `$${n < 0.01 ? n.toFixed(5) : n.toFixed(4)}`;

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

/** Upper-bound cost: assumes every item is relevant and every item makes a case that gets a hook. */
function estimateCost(articleChars: number[]): { usd: number; inputTokens: number; outputTokens: number } {
  const price = (model: string) => priceFor(model) ?? { input: 0, output: 0 };
  let cost = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  const add = (model: string, input: number, output: number) => {
    inputTokens += input;
    outputTokens += output;
    cost += (input * price(model).input + output * price(model).output) / 1_000_000;
  };
  for (const chars of articleChars) {
    add(cfg.models.relevance, tok(RELEVANCE_SYSTEM.length + Math.min(chars, cfg.relevance_max_chars) + 300), cfg.estimate_output_tokens.relevance);
    // Extraction input also carries the JSON schema (~2,500 characters).
    add(cfg.models.extract, tok(EXTRACT_SYSTEM.length + 2500 + Math.min(chars, cfg.extract_max_chars) + 300), cfg.estimate_output_tokens.extract);
    add(cfg.models.hook, tok(HOOK_SYSTEM.length + 400), cfg.estimate_output_tokens.hook);
  }
  return { usd: cost, inputTokens, outputTokens };
}

function toItem(c: CollectedItem): Omit<Item, "excerpt"> {
  return {
    id: `itm-${urlHash(c.url).slice(0, 12)}`,
    url: c.url,
    title: c.title,
    publisher: c.publisher,
    published_at: c.published_at,
    source_type: c.source_type,
    state: c.state ?? null,
    collector: c.collector,
    ...(c.query ? { found_by: c.query, found_by_group: c.query_group } : {}),
    ...(c.recheck_case_id ? { recheck_case_id: c.recheck_case_id } : {}),
  };
}

const snippetText = (c: CollectedItem) => [c.title, c.snippet].filter(Boolean).join("\n");

async function main() {
  const flags = parseFlags();
  if (flags.limit > cfg.confirm_above_items && !flags.yes) {
    throw new Error(
      `--limit ${flags.limit} would send more than ${cfg.confirm_above_items} items to AI. Re-run with --yes to confirm.`,
    );
  }
  const started_at = new Date().toISOString();
  const snapshot = await readStore("live");
  console.log(`Store: ${storeBackend("live") === "supabase" ? "Supabase" : ".data/live.json"} (${snapshot.cases.length} cases)`);
  const limiter = new DomainLimiter(1000);
  const fetcher = new ArticleFetcher({ limiter, timeoutMs: 15_000, minChars: 400 });

  // ---- 1. Collect ----
  const backfill = flags.since > 1 && !flags.recheck;
  const serperCap = flags.recheck ? cfg.recheck_max_serper_calls : backfill ? cfg.backfill_max_serper_calls : cfg.serper_max_calls_per_run;
  const kind: Run["kind"] = flags.recheck ? "recheck" : backfill ? "backfill" : "daily";
  const now0 = new Date();
  const targets = flags.recheck ? recheckTargets(snapshot, now0).filter((t) => !flags.onlyState || t.state === flags.onlyState) : [];
  if (flags.recheck) {
    console.log(`Weekly re-check: ${targets.length} Watchlist case(s) in ${flags.onlyState ?? "all states"}, past ${flags.since} days; Serper cap ${serperCap} searches…`);
  } else {
    console.log(
      `Collecting for ${flags.states.join(", ")}, past ${flags.since === 1 ? "day" : `${flags.since} days (backfill)`}; Serper cap ${serperCap} searches…`,
    );
  }
  const [news, agency] = flags.recheck
    ? await collectRecheck(targets, { serperApiKey: process.env.SERPER_API_KEY, maxSerperCalls: serperCap, sinceDays: flags.since, limiter, now: now0 }).then(
        (r) => [{ ...r, byQuery: Object.fromEntries(targets.filter((t) => t.case_id in r.byCase).map((t) => [t.query, r.byCase[t.case_id]])) }, { items: [], notes: [] }] as const,
      )
    : await Promise.all([
    collectNews({
      queries: [
        ...queriesConfig.serper_broad.map((text) => ({ text, group: "broad" as const })),
        ...queriesConfig.serper_precise.map((text) => ({ text, group: "precise" as const })),
      ],
      states: flags.states,
      maxSerperCalls: serperCap,
      sinceDays: flags.since,
      maxPages: cfg.backfill_max_pages,
      serperApiKey: process.env.SERPER_API_KEY,
      limiter,
    }),
    collectAgencyFeeds(agenciesConfig.agencies, {
      states: flags.states,
      maxAgeDays: Math.max(agenciesConfig.max_age_days, flags.since),
      limiter,
      robots: fetcher.robots,
    }),
  ]);
  // Prosecutor releases first, so a syndicated news copy is the one dropped as a duplicate.
  const collected = [...agency.items, ...news.items];
  const by_collector: Partial<Record<Collector, number>> = {};
  for (const c of collected) by_collector[c.collector] = (by_collector[c.collector] ?? 0) + 1;

  // ---- 2. Dedupe ----
  const { kept, alreadySeen, duplicates } = dedupe(collected, snapshot.items);

  // ---- 3. Prefilter (title + snippet; the full text is checked again after fetching) ----
  const passed = kept.filter((c) => prefilter(snippetText(c)).pass);
  const failed = kept.filter((c) => !prefilter(snippetText(c)).pass);
  const candidates = [...passed].sort(
    (a, b) =>
      Number(b.source_type === "prosecutor") - Number(a.source_type === "prosecutor") ||
      b.published_at.localeCompare(a.published_at),
  );

  const stats: CollectStats = {
    by_collector,
    serper_calls: news.serperCalls,
    serper_max_calls: serperCap,
    since_days: flags.since,
    by_query: news.byQuery,
    used_rss_fallback: news.usedRss,
    duplicates,
    already_seen: alreadySeen,
    prefilter_dropped: failed.length,
    left_for_later: 0,
    text_unavailable_domains: {},
    notes: [...news.notes, ...agency.notes],
  };

  console.log(`\nCollected: ${Object.entries(by_collector).map(([k, v]) => `${k} ${v}`).join(", ") || "nothing"}`);
  console.log(`Serper calls used: ${news.serperCalls} of ${serperCap}${news.usedRss ? " (switched to Google News RSS)" : ""}`);
  console.log(`Already stored: ${alreadySeen} · Syndicated duplicates: ${duplicates.length} · New: ${kept.length}`);
  console.log(`Prefilter: ${passed.length} pass, ${failed.length} dropped`);
  for (const n of stats.notes) console.log(`  note: ${n}`);
  if (flags.recheck) {
    const byCase = "byCase" in news ? news.byCase : {};
    for (const t of targets) {
      const n = byCase[t.case_id];
      console.log(`  ${n === undefined ? "  (not searched)" : String(n).padStart(3) + " results"}  ${t.case_id}  ${t.query}`);
    }
  }

  if (flags.dryRun) {
    const perCollector: Record<string, number> = {};
    for (const c of passed) perCollector[c.collector] = (perCollector[c.collector] ?? 0) + 1;
    console.log(`\nUnique new items after dedupe and prefilter: ${passed.length} (${Object.entries(perCollector).map(([k, v]) => `${k} ${v}`).join(", ") || "none"})`);
    console.log("\nPer query (raw results before dedupe → unique new items passing the prefilter):");
    const passedBy: Record<string, number> = {};
    for (const c of passed) if (c.query) passedBy[c.query] = (passedBy[c.query] ?? 0) + 1;
    for (const [q, raw] of Object.entries(news.byQuery)) console.log(`  ${String(raw).padStart(4)} → ${String(passedBy[q] ?? 0).padStart(3)}  ${q}`);
    const n = Math.min(flags.limit, candidates.length);
    const est = estimateCost(Array(n).fill(cfg.estimate_article_chars));
    const estAll = estimateCost(Array(candidates.length).fill(cfg.estimate_article_chars));
    console.log(`\nDry run: up to ${n} items would go to AI with --limit ${flags.limit}; all ${candidates.length} would need --limit ${candidates.length}${candidates.length > cfg.confirm_above_items ? " --yes" : ""}.`);
    console.log(`Estimated cost, upper bound (${cfg.estimate_article_chars.toLocaleString()}-character articles, all relevant):`);
    console.log(`  with --limit ${flags.limit}: ${usd(est.usd)} (~${est.inputTokens.toLocaleString()} input, ~${est.outputTokens.toLocaleString()} output tokens)`);
    console.log(`  all ${candidates.length} items: ${usd(estAll.usd)} (~${estAll.inputTokens.toLocaleString()} input, ~${estAll.outputTokens.toLocaleString()} output tokens)`);
    for (const c of candidates.slice(0, Math.min(n, 30))) console.log(`  · [${c.collector}] ${c.title} (${c.publisher})`);
    if (n > 30) console.log(`  … and ${n - 30} more`);
    console.log("\nNo AI calls made, nothing saved.");
    return;
  }

  // ---- 4. Fetch article text, in priority order, until `limit` items have text ----
  console.log(`\nFetching article text (robots.txt respected, 1 request/second per domain)…`);
  const inputs: PipelineInput[] = failed.map((c) => ({ item: toItem(c), text: snippetText(c) }));
  let withText = 0;
  let idx = 0;
  const unavailable = (c: CollectedItem, reason: string, url: string) => {
    const d = hostOf(url) || "unknown";
    const entry = (stats.text_unavailable_domains[d] ??= { count: 0, reasons: [] });
    entry.count++;
    if (!entry.reasons.includes(reason)) entry.reasons.push(reason);
    inputs.push({ item: toItem(c), text: snippetText(c), text_unavailable: reason });
  };
  while (idx < candidates.length && withText < flags.limit) {
    const chunk = candidates.slice(idx, idx + cfg.fetch_concurrency);
    idx += chunk.length;
    const results = await mapLimit(chunk, cfg.fetch_concurrency, (c) => fetcher.fetch(c.url));
    chunk.forEach((c, i) => {
      const r = results[i];
      if (!r.ok) return unavailable(c, r.reason, r.finalUrl);
      if (withText >= flags.limit) return void stats.left_for_later++;
      withText++;
      // Keep the collected URL (stable for dedupe), except Google News redirects resolved to the real page.
      const url = hostOf(c.url) === "news.google.com" ? r.finalUrl : c.url;
      inputs.push({ item: toItem({ ...c, url }), text: `${c.title}\n\n${r.text}` });
    });
  }
  stats.left_for_later += candidates.length - idx;

  const toAi = inputs.filter((x) => !x.text_unavailable && prefilter(x.text).pass);
  const est = estimateCost(toAi.map((x) => x.text.length));
  console.log(`\n${toAi.length} items will go to AI. Estimated cost, upper bound: ${usd(est.usd)} (~${est.inputTokens.toLocaleString()} input, ~${est.outputTokens.toLocaleString()} output tokens).`);
  console.log(`${inputs.filter((x) => x.text_unavailable).length} items have no text (kept with their snippet, no AI). ${stats.left_for_later} relevant-looking items left for a later run (limit).`);

  // ---- 5–7. Relevance → extract → verify quotes (concurrency-limited, no store writes) ----
  const session = new AiSession();
  const analyzed = await analyzeItems(
    snapshot,
    inputs,
    { relevance: makeRelevanceFilter(session), extract: makeExtractor(session) },
    {
      concurrency: cfg.concurrency,
      errors: {
        isNeedsReview: (e) => e instanceof NeedsReviewError,
        isUnavailable: (e) => e instanceof AiUnavailableError,
      },
      onDone: (a, done, total) => {
        if (a.analysis.kind === "dropped_prefilter") return;
        process.stdout.write(`  [${done}/${total}] ${a.analysis.kind.padEnd(17)} ${a.item.title.slice(0, 80)}\n`);
      },
    },
  );

  // ---- 8. Juvenile / acquittal rules → merge → save (short write on a fresh copy of the store) ----
  let run!: Run;
  await mutateStore((store) => {
    run = applyAnalyses(store, analyzed, { items_in: inputs.length, started_at, mode: "live" });
    // Syndicated copies of a juvenile-court or acquitted article must not keep its headline or link.
    const redacted = new Set(
      analyzed.filter((a) => store.items.some((i) => i.id === a.item.id && i.url.startsWith(REDACTED_URL_PREFIX))).map((a) => urlHash(a.item.url)),
    );
    stats.duplicates = stats.duplicates.map((d) =>
      d.duplicate_of.startsWith(REDACTED_URL_PREFIX) || redacted.has(urlHash(d.duplicate_of)) || mentionsJuvenile({ title: d.title, excerpt: "" })
        ? { title: "(removed)", publisher: d.publisher, url: redactedUrl(d.url), duplicate_of: redactedUrl(d.duplicate_of) }
        : d,
    );
    run.collect = stats;
    run.kind = kind;
    run.ai_calls = session.calls;
    run.ai_notes = session.notes;
    if (flags.recheck) {
      const searched = new Set("searched" in news ? news.searched : []);
      const at = new Date().toISOString();
      for (const c of store.cases) if (searched.has(c.id)) c.rechecked_at = at;
    }
  }, "live");

  // ---- 9. Hook sentences for new and updated cases (Haiku; template on failure) ----
  const touched = [...new Set(run.log.filter((e) => e.case_id && (e.outcome === "new_case" || e.outcome === "merged")).map((e) => e.case_id!))];
  const hooks = new Map<string, { text: string; facts_key: string }>();
  if (touched.length && !session.unavailableReason) {
    const store = await readStore("live");
    const writeHook = makeHookWriter(session);
    await mapLimit(touched, cfg.concurrency, async (id) => {
      const record = store.cases.find((c) => c.id === id);
      if (!record) return;
      const facts = applyOverrides(record);
      const key = hookFactsKey(facts);
      if (record.hook?.facts_key === key) return;
      try {
        const h = await writeHook(record, facts);
        if (h.source === "ai") hooks.set(id, { text: h.text, facts_key: key });
        else session.notes.push(`Hook for ${id} used the template: ${h.error}`);
      } catch (e) {
        session.notes.push(`Hooks stopped: ${e instanceof Error ? e.message : String(e)}`);
      }
    });
  }
  await mutateStore((store) => {
    for (const [id, h] of hooks) {
      const c = store.cases.find((x) => x.id === id);
      if (c) c.hook = { ...h, model: cfg.models.hook, at: new Date().toISOString() };
    }
    const saved = store.runs.find((r) => r.id === run.id);
    if (saved) {
      saved.ai_calls = session.calls;
      saved.ai_notes = session.notes;
      saved.finished_at = new Date().toISOString();
    }
  }, "live");

  // ---- 10. CSV of all live cases, sorted by score ----
  const final = await readStore("live");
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

  // ---- Report ----
  const count = (o: string) => run.log.filter((e) => e.outcome === o).length;
  const t = session.totals();
  const aiItems = new Set(session.calls.filter((c) => c.item_id).map((c) => c.item_id)).size;
  console.log(`\n=== Run ${run.id} ===`);
  console.log(`Collected per source: ${Object.entries(by_collector).map(([k, v]) => `${k} ${v}`).join(", ") || "none"}`);
  console.log(`Dropped: already stored ${alreadySeen}, duplicates ${duplicates.length}, prefilter ${count("dropped_prefilter")}, text unavailable ${count("text_unavailable")}, not relevant ${count("dropped_relevance")}, juvenile ${count("dropped_gate_juvenile")}, acquitted ${count("blocked_acquitted")}`);
  console.log(`Needs review: ${count("needs_review")} · AI errors (not saved, retried next run): ${count("ai_error")}`);
  console.log(`Cases: ${count("new_case")} new, ${count("merged")} merged · Quote problems: ${run.log.reduce((n, e) => n + e.quote_problems.length, 0)}`);
  console.log(`Serper calls: ${news.serperCalls}/${serperCap}`);
  console.log(`AI: ${t.calls} calls, ${t.input_tokens.toLocaleString()} input + ${t.output_tokens.toLocaleString()} output tokens (${t.cache_read_input_tokens.toLocaleString()} cache reads), est. ${usd(t.cost_usd)}`);
  if (aiItems && t.input_tokens > 0) console.log(`Est. cost per 1,000 items sent to AI: ${usd((t.cost_usd / aiItems) * 1000)}`);
  for (const n of session.notes) console.log(`  AI note: ${n}`);
  const topDomains = Object.entries(stats.text_unavailable_domains).sort((a, b) => b[1].count - a[1].count).slice(0, 8);
  if (topDomains.length) console.log(`Text unavailable, top domains: ${topDomains.map(([d, v]) => `${d} ×${v.count} (${v.reasons.join("/")})`).join("; ")}`);

  if (flags.recheck) {
    const before = new Map(snapshot.cases.map((c) => [c.id, evaluateCase(c, now0).list]));
    const moved = evaluated.filter((c) => before.has(c.record.id) && before.get(c.record.id) !== c.list);
    console.log(`\nRe-check: ${targets.length} Watchlist case(s), ${"searched" in news ? news.searched.length : 0} searched, ${count("merged")} new item(s) merged into existing cases.`);
    for (const c of moved) console.log(`  moved ${before.get(c.record.id)} → ${c.list}: ${c.hook}`);
    if (!moved.length) console.log("  No case changed list.");
  }

  const runCases = evaluated.filter((c) => touched.includes(c.record.id)).slice(0, 5);
  if (runCases.length) {
    console.log("\nTop cases from this run:");
    for (const c of runCases) console.log(`  ${String(c.score).padStart(3)}  ${c.list.padEnd(9)} ${c.hook}`);
  }
  console.log(`\nCSV: ${path.relative(process.cwd(), csvPath)} (${evaluated.length} cases)`);
  if (session.unavailableReason) {
    console.error(`\nAI unavailable: ${session.unavailableReason}\nItems that needed AI were not saved and will be retried on the next run.`);
    process.exitCode = 2;
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
