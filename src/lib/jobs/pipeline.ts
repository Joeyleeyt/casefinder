// The live pipeline: collect → dedupe → prefilter → fetch text → relevance → extract → verify quotes →
// (juvenile / acquittal rules) → merge → save → hooks. Used by `npm run pipeline` and the scheduled jobs
// (/api/cron/collect, /api/cron/recheck). Never stores article text.
import { AiSession, AiUnavailableError, NeedsReviewError } from "../ai/client";
import { makeExtractor } from "../ai/extract";
import { hookFactsKey, makeHookWriter } from "../ai/hook";
import { EXTRACT_SYSTEM, HOOK_SYSTEM, RELEVANCE_SYSTEM } from "../ai/prompts";
import { makeRelevanceFilter } from "../ai/relevance";
import { collectAgencyFeeds } from "../collect/agency-feeds";
import { ArticleFetcher } from "../collect/fetch-article";
import { DomainLimiter, hostOf, mapLimit } from "../collect/http";
import { collectNews } from "../collect/news";
import type { CollectedItem } from "../collect/types";
import { REDACTED_URL_PREFIX, dedupe, redactedUrl, urlHash } from "../collect/url";
import { agenciesConfig, aiConfig, priceFor, queriesConfig } from "../config";
import { applyOverrides, evaluateCase } from "../pipeline/evaluate";
import { prefilter } from "../pipeline/prefilter";
import { collectRecheck, recheckTargets } from "../pipeline/recheck";
import { TIME_LIMIT_REASON, analyzeItems, applyAnalyses, mentionsJuvenile, type PipelineInput } from "../pipeline/run";
import { mutateStore, readStore, storeBackend } from "../store";
import type { Collector, CollectStats, Item, Run } from "../types";

const cfg = aiConfig;
const tok = (chars: number) => Math.ceil(chars / 4); // rough: ~4 characters per token
export const usd = (n: number) => `$${n < 0.01 ? n.toFixed(5) : n.toFixed(4)}`;

export interface LiveOptions {
  /** Max items sent to AI. */
  limit: number;
  /** Look back this many days (1 = the daily run). */
  since: number;
  recheck: boolean;
  /** States to collect for (daily/backfill). */
  states: string[];
  /** Re-check: only this state's Watchlist cases. */
  onlyState: string | null;
  /** Collect and prefilter only: no AI calls, nothing saved. */
  dryRun: boolean;
  /** Epoch ms: no new item goes to AI after this; hooks stop at `hardDeadline`. */
  deadline?: number;
  hardDeadline?: number;
}

export interface LiveResult {
  run: Run | null;
  /** Set when the AI could not be reached (no key, no credit…): items that needed it were not saved. */
  aiUnavailable: string | null;
  /** One-line summary for logs and alerts. */
  summary: string;
}

/** Upper-bound cost: assumes every item is relevant and every item makes a case that gets a hook. */
export function estimateCost(articleChars: number[]): { usd: number; inputTokens: number; outputTokens: number } {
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

export async function runLivePipeline(flags: LiveOptions, log: (line: string) => void): Promise<LiveResult> {
  const started_at = new Date().toISOString();
  const snapshot = await readStore("live");
  log(`Store: ${storeBackend("live") === "supabase" ? "Supabase" : ".data/live.json"} (${snapshot.cases.length} cases)`);
  const limiter = new DomainLimiter(1000);
  const fetcher = new ArticleFetcher({ limiter, timeoutMs: 15_000, minChars: 400 });

  // ---- 1. Collect ----
  const backfill = flags.since > 1 && !flags.recheck;
  const serperCap = flags.recheck ? cfg.recheck_max_serper_calls : backfill ? cfg.backfill_max_serper_calls : cfg.serper_max_calls_per_run;
  const kind: Run["kind"] = flags.recheck ? "recheck" : backfill ? "backfill" : "daily";
  const now0 = new Date();
  const targets = flags.recheck ? recheckTargets(snapshot, now0).filter((t) => !flags.onlyState || t.state === flags.onlyState) : [];
  if (flags.recheck) {
    log(`Watchlist re-check: ${targets.length} Watchlist case(s) in ${flags.onlyState ?? "all states"}, past ${flags.since} days; Serper cap ${serperCap} searches…`);
  } else {
    log(`Collecting for ${flags.states.join(", ")}, past ${flags.since === 1 ? "day" : `${flags.since} days (backfill)`}; Serper cap ${serperCap} searches…`);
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

  log("");
  log(`Collected: ${Object.entries(by_collector).map(([k, v]) => `${k} ${v}`).join(", ") || "nothing"}`);
  log(`Serper calls used: ${news.serperCalls} of ${serperCap}${news.usedRss ? " (switched to Google News RSS)" : ""}`);
  log(`Already stored: ${alreadySeen} · Syndicated duplicates: ${duplicates.length} · New: ${kept.length}`);
  log(`Prefilter: ${passed.length} pass, ${failed.length} dropped`);
  for (const n of stats.notes) log(`  note: ${n}`);
  if (flags.recheck) {
    const byCase = "byCase" in news ? news.byCase : {};
    for (const t of targets) {
      const n = byCase[t.case_id];
      log(`  ${n === undefined ? "  (not searched)" : String(n).padStart(3) + " results"}  ${t.case_id}  ${t.query}`);
    }
  }

  if (flags.dryRun) {
    const perCollector: Record<string, number> = {};
    for (const c of passed) perCollector[c.collector] = (perCollector[c.collector] ?? 0) + 1;
    log("");
    log(`Unique new items after dedupe and prefilter: ${passed.length} (${Object.entries(perCollector).map(([k, v]) => `${k} ${v}`).join(", ") || "none"})`);
    log("");
    log("Per query (raw results before dedupe → unique new items passing the prefilter):");
    const passedBy: Record<string, number> = {};
    for (const c of passed) if (c.query) passedBy[c.query] = (passedBy[c.query] ?? 0) + 1;
    for (const [q, raw] of Object.entries(news.byQuery)) log(`  ${String(raw).padStart(4)} → ${String(passedBy[q] ?? 0).padStart(3)}  ${q}`);
    const n = Math.min(flags.limit, candidates.length);
    const est = estimateCost(Array(n).fill(cfg.estimate_article_chars));
    const estAll = estimateCost(Array(candidates.length).fill(cfg.estimate_article_chars));
    log("");
    log(`Dry run: up to ${n} items would go to AI with --limit ${flags.limit}; all ${candidates.length} would need --limit ${candidates.length}${candidates.length > cfg.confirm_above_items ? " --yes" : ""}.`);
    log(`Estimated cost, upper bound (${cfg.estimate_article_chars.toLocaleString()}-character articles, all relevant):`);
    log(`  with --limit ${flags.limit}: ${usd(est.usd)} (~${est.inputTokens.toLocaleString()} input, ~${est.outputTokens.toLocaleString()} output tokens)`);
    log(`  all ${candidates.length} items: ${usd(estAll.usd)} (~${estAll.inputTokens.toLocaleString()} input, ~${estAll.outputTokens.toLocaleString()} output tokens)`);
    for (const c of candidates.slice(0, Math.min(n, 30))) log(`  · [${c.collector}] ${c.title} (${c.publisher})`);
    if (n > 30) log(`  … and ${n - 30} more`);
    log("");
    log("No AI calls made, nothing saved.");
    return {
      run: null,
      aiUnavailable: null,
      summary: `Dry run: ${news.serperCalls} searches, ${passed.length} new items pass the prefilter, ${n} would go to AI.`,
    };
  }

  // ---- 4. Fetch article text, in priority order, until `limit` items have text ----
  log("");
  log(`Fetching article text (robots.txt respected, 1 request/second per domain)…`);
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
  while (idx < candidates.length && withText < flags.limit && !(flags.deadline && Date.now() >= flags.deadline)) {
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
  log("");
  log(`${toAi.length} items will go to AI. Estimated cost, upper bound: ${usd(est.usd)} (~${est.inputTokens.toLocaleString()} input, ~${est.outputTokens.toLocaleString()} output tokens).`);
  log(`${inputs.filter((x) => x.text_unavailable).length} items have no text (kept with their snippet, no AI). ${stats.left_for_later} relevant-looking items left for a later run (limit).`);

  // ---- 5–7. Relevance → extract → verify quotes (concurrency-limited, no store writes) ----
  const session = new AiSession();
  const analyzed = await analyzeItems(
    snapshot,
    inputs,
    { relevance: makeRelevanceFilter(session), extract: makeExtractor(session) },
    {
      concurrency: cfg.concurrency,
      deadline: flags.deadline,
      errors: {
        isNeedsReview: (e) => e instanceof NeedsReviewError,
        isUnavailable: (e) => e instanceof AiUnavailableError,
      },
      onDone: (a, done, total) => {
        if (a.analysis.kind === "dropped_prefilter") return;
        log(`  [${done}/${total}] ${a.analysis.kind.padEnd(17)} ${a.item.title.slice(0, 80)}`);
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
    let skipped = 0;
    await mapLimit(touched, cfg.concurrency, async (id) => {
      const record = store.cases.find((c) => c.id === id);
      if (!record) return;
      const facts = applyOverrides(record);
      const key = hookFactsKey(facts);
      if (record.hook?.facts_key === key) return;
      if (flags.hardDeadline && Date.now() >= flags.hardDeadline) return void skipped++;
      try {
        const h = await writeHook(record, facts);
        if (h.source === "ai") hooks.set(id, { text: h.text, facts_key: key });
        else session.notes.push(`Hook for ${id} used the template: ${h.error}`);
      } catch (e) {
        session.notes.push(`Hooks stopped: ${e instanceof Error ? e.message : String(e)}`);
      }
    });
    if (skipped) session.notes.push(`Run time limit: ${skipped} case(s) keep the template hook until their next update.`);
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

  // ---- Report ----
  const count = (o: string) => run.log.filter((e) => e.outcome === o).length;
  const t = session.totals();
  const aiItems = new Set(session.calls.filter((c) => c.item_id).map((c) => c.item_id)).size;
  log("");
  log(`=== Run ${run.id} ===`);
  log(`Collected per source: ${Object.entries(by_collector).map(([k, v]) => `${k} ${v}`).join(", ") || "none"}`);
  log(`Dropped: already stored ${alreadySeen}, duplicates ${duplicates.length}, prefilter ${count("dropped_prefilter")}, text unavailable ${count("text_unavailable")}, not relevant ${count("dropped_relevance")}, juvenile ${count("dropped_gate_juvenile")}, acquitted ${count("blocked_acquitted")}`);
  log(`Needs review: ${count("needs_review")} · AI errors (not saved, retried next run): ${count("ai_error")}`);
  log(`Cases: ${count("new_case")} new, ${count("merged")} merged · Quote problems: ${run.log.reduce((n, e) => n + e.quote_problems.length, 0)}`);
  log(`Serper calls: ${news.serperCalls}/${serperCap}`);
  log(`AI: ${t.calls} calls, ${t.input_tokens.toLocaleString()} input + ${t.output_tokens.toLocaleString()} output tokens (${t.cache_read_input_tokens.toLocaleString()} cache reads), est. ${usd(t.cost_usd)}`);
  if (aiItems && t.input_tokens > 0) log(`Est. cost per 1,000 items sent to AI: ${usd((t.cost_usd / aiItems) * 1000)}`);
  for (const n of session.notes) log(`  AI note: ${n}`);
  const topDomains = Object.entries(stats.text_unavailable_domains).sort((a, b) => b[1].count - a[1].count).slice(0, 8);
  if (topDomains.length) log(`Text unavailable, top domains: ${topDomains.map(([d, v]) => `${d} ×${v.count} (${v.reasons.join("/")})`).join("; ")}`);

  const final = await readStore("live", ["cases"]);
  const evaluated = final.cases.map((c) => evaluateCase(c)).sort((a, b) => b.score - a.score);
  if (flags.recheck) {
    const before = new Map(snapshot.cases.map((c) => [c.id, evaluateCase(c, now0).list]));
    const moved = evaluated.filter((c) => before.has(c.record.id) && before.get(c.record.id) !== c.list);
    log("");
    log(`Re-check: ${targets.length} Watchlist case(s), ${"searched" in news ? news.searched.length : 0} searched, ${count("merged")} new item(s) merged into existing cases.`);
    for (const c of moved) log(`  moved ${before.get(c.record.id)} → ${c.list}: ${c.hook}`);
    if (!moved.length) log("  No case changed list.");
  }
  const runCases = evaluated.filter((c) => touched.includes(c.record.id)).slice(0, 5);
  if (runCases.length) {
    log("");
    log("Top cases from this run:");
    for (const c of runCases) log(`  ${String(c.score).padStart(3)}  ${c.list.padEnd(9)} ${c.hook}`);
  }
  const timeLimited = run.log.some((e) => e.outcome === "ai_error" && e.detail.includes(TIME_LIMIT_REASON));
  const summary =
    `${run.id} (${kind}): ${news.serperCalls} searches, ${toAi.length} items to AI, ` +
    `${count("new_case")} new case(s), ${count("merged")} merged, ${count("needs_review")} need review, ` +
    `est. ${usd(t.cost_usd)}${timeLimited ? ", stopped at the time limit" : ""}.`;
  if (session.unavailableReason) {
    log("");
    log(`AI unavailable: ${session.unavailableReason}`);
    log("Items that needed AI were not saved and will be retried on the next run.");
  }
  return { run, aiUnavailable: session.unavailableReason ?? null, summary };
}
