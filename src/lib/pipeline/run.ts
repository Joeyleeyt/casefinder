// Runs collected items through the workflow:
// prefilter → relevance filter → extract → verify quotes → (juvenile / acquittal rules) → merge.
// Gates, score and routing are not stored: they are computed on read by evaluate.ts.
//
// Two stages:
//  1. analyzeItems: the AI work (relevance, extraction, quote checks). Read-only on the store and
//     run with a concurrency limit, so the live script can do it before taking the store.
//  2. applyAnalyses: the store changes (juvenile/acquittal rules, merge, audit log), in date order.
// runPipeline does both. The AI steps sit behind two small interfaces so mocks and Claude calls swap.
import { createHash } from "node:crypto";
import { redactedUrl } from "../collect/url";
import { MOCK_ITEMS, MOCK_YOUTUBE, type MockItem } from "../mock/items";
import { evaluateCase } from "./evaluate";
import { findHintedCase, findMatchingCase, mergeItemIntoCase, newCaseFromItem, normalizeName, primarySuspect } from "./merge";
import { prefilter } from "./prefilter";
import { verifyQuotes } from "./verify-quotes";
import type { CaseFacts, Collector, ExtractedEvidence, Item, Run, RunLogEntry, Store } from "../types";

export interface RelevanceFilter {
  (item: Item, text: string): Promise<{ relevant: boolean; reason: string }>;
}
export interface Extractor {
  (item: Item, text: string): Promise<{ facts: Partial<CaseFacts>; evidence: ExtractedEvidence[] }>;
}

/** One item going into the pipeline. `text` stays in memory only. */
export interface PipelineInput {
  item: Omit<Item, "excerpt">;
  text: string;
  /** Set when the article text could not be fetched: the item is kept with its snippet, no AI. */
  text_unavailable?: string;
}

/** Errors the AI layer can raise. Anything else is treated as a temporary failure. */
export interface AiErrorKinds {
  /** Refusal or output cut off: keep the item, mark it for a person. */
  isNeedsReview(e: unknown): boolean;
  /** No key, no credit, unknown model: stop calling the AI for the rest of the run. */
  isUnavailable(e: unknown): boolean;
}

export type Analysis =
  | { kind: "dropped_prefilter" }
  | { kind: "text_unavailable"; reason: string }
  | { kind: "dropped_relevance"; reason: string }
  | { kind: "needs_review"; reason: string }
  | { kind: "ai_error"; reason: string }
  | { kind: "extracted"; facts: Partial<CaseFacts>; evidence: ExtractedEvidence[]; problems: string[]; relevance: string };

export interface Analyzed {
  input: PipelineInput;
  item: Item;
  analysis: Analysis;
}

// ---- Mock AI steps (read the answers from mock/items.ts) ----
const byId = (id: string): MockItem => {
  const m = MOCK_ITEMS.find((x) => x.item.id === id);
  if (!m) throw new Error(`No mock item ${id}`);
  return m;
};
export const mockRelevance: RelevanceFilter = async (item) => byId(item.id).relevance;
export const mockExtractor: Extractor = async (item) => {
  const m = byId(item.id);
  return { facts: structuredClone(m.extraction), evidence: structuredClone(m.evidence) };
};

export function blockingKey(facts: Partial<CaseFacts>): string | null {
  const s = facts.suspects ? primarySuspect({ suspects: facts.suspects }) : null;
  if (!s) return null;
  return createHash("sha256")
    .update(`${normalizeName(s.name)}|${facts.state ?? ""}`)
    .digest("hex")
    .slice(0, 16);
}

function excerptOf(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > 220 ? `${flat.slice(0, 217)}…` : flat;
}

/** True when an item's title or excerpt mentions a juvenile. */
export function mentionsJuvenile(item: Pick<Item, "title" | "excerpt">): boolean {
  return /\bjuvenile\b/i.test(`${item.title} ${item.excerpt}`);
}

function redactJuvenile(item: Item): Item {
  return { ...item, url: redactedUrl(item.url), title: "Juvenile case (title removed)", excerpt: "[Removed: mentions a juvenile]" };
}

export const TIME_LIMIT_REASON = "Run time limit reached: left for the next run";

const NO_ERRORS: AiErrorKinds ={ isNeedsReview: () => false, isUnavailable: () => false };

/** Stage 1: prefilter, relevance, extraction and quote checks. Does not change the store. */
export async function analyzeItems(
  store: Pick<Store, "items">,
  incoming: PipelineInput[],
  ai: { relevance: RelevanceFilter; extract: Extractor },
  opts: {
    concurrency?: number;
    errors?: AiErrorKinds;
    onDone?: (a: Analyzed, done: number, total: number) => void;
    /** Epoch ms. Items not started by then are not sent to AI (ai_error: not saved, picked up by a later run). */
    deadline?: number;
    now?: () => number;
  } = {},
): Promise<Analyzed[]> {
  const now = opts.now ?? Date.now;
  const errors = opts.errors ?? NO_ERRORS;
  const seen = new Set(store.items.flatMap((i) => [i.url, i.id]));
  const todo = incoming.filter((x) => !seen.has(x.item.url) && !seen.has(x.item.id)); // already collected
  let stopped: string | null = null;

  const analyzeOne = async (input: PipelineInput): Promise<Analyzed> => {
    const item: Item = { ...input.item, excerpt: excerptOf(input.text) };
    const done = (analysis: Analysis): Analyzed => ({ input, item, analysis });

    if (!prefilter(input.text).pass) return done({ kind: "dropped_prefilter" });
    if (input.text_unavailable) return done({ kind: "text_unavailable", reason: input.text_unavailable });
    if (stopped) return done({ kind: "ai_error", reason: `AI unavailable: ${stopped}` });
    if (opts.deadline !== undefined && now() >= opts.deadline) return done({ kind: "ai_error", reason: TIME_LIMIT_REASON });

    try {
      const rel = await ai.relevance(item, input.text);
      if (!rel.relevant) return done({ kind: "dropped_relevance", reason: rel.reason });
      const extracted = await ai.extract(item, input.text);
      // Quotes are checked against the full text, which is then dropped (never stored).
      const { facts, evidence, problems } = verifyQuotes(extracted.facts, extracted.evidence, input.text);
      return done({ kind: "extracted", facts, evidence, problems, relevance: rel.reason });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (errors.isNeedsReview(e)) return done({ kind: "needs_review", reason: msg });
      if (errors.isUnavailable(e)) stopped ??= msg;
      return done({ kind: "ai_error", reason: msg });
    }
  };

  const limit = Math.max(1, opts.concurrency ?? 1);
  const out = new Array<Analyzed>(todo.length);
  let next = 0;
  let finished = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, todo.length) }, async () => {
      while (next < todo.length) {
        const i = next++;
        out[i] = await analyzeOne(todo[i]);
        opts.onDone?.(out[i], ++finished, todo.length);
      }
    }),
  );
  return out;
}

/** Stage 2: juvenile/acquittal rules and merge, oldest item first. Changes the store. */
export function applyAnalyses(
  store: Store,
  analyzed: Analyzed[],
  meta: { items_in: number; started_at?: string; mode?: Run["mode"] } = { items_in: analyzed.length },
): Run {
  const started_at = meta.started_at ?? new Date().toISOString();
  const log: RunLogEntry[] = [];
  const now = new Date();
  const audit = (action: string, case_id: string | undefined, detail: Record<string, unknown>) =>
    store.audit_log.push({ at: new Date().toISOString(), actor: "system", action, case_id, detail });

  // A re-check item may join the case it was searched for even without a victim name or date.
  const matchFor = (facts: Partial<CaseFacts>, item: Item) =>
    findMatchingCase(store.cases, facts, item.published_at) ?? (item.recheck_case_id ? findHintedCase(store.cases, facts, item.recheck_case_id) : null);

  const sorted = [...analyzed].sort((a, b) => a.item.published_at.localeCompare(b.item.published_at));
  for (const { item, analysis: a } of sorted) {
    if (store.items.some((i) => i.url === item.url || i.id === item.id)) continue; // stored meanwhile
    const entry: RunLogEntry = {
      item_id: item.id, title: item.title, publisher: item.publisher, source: item.collector as Collector | undefined,
      outcome: "new_case", detail: "", quote_problems: [],
    };
    log.push(entry);

    // Items stored without extraction never reach the juvenile gate, so redact any that mention
    // a juvenile: keep the link, drop the title and excerpt (they may name a minor).
    const unextracted = mentionsJuvenile(item) ? redactJuvenile(item) : item;
    if (a.kind !== "extracted" && a.kind !== "ai_error") entry.title = unextracted.title;

    switch (a.kind) {
      case "dropped_prefilter":
        store.items.push(unextracted);
        entry.outcome = "dropped_prefilter";
        entry.detail = "No homicide keywords";
        continue;
      case "text_unavailable":
        store.items.push({ ...unextracted, text_unavailable: a.reason });
        entry.outcome = "text_unavailable";
        entry.detail = `Text unavailable (${a.reason}). Kept with its snippet; extraction skipped.`;
        continue;
      case "dropped_relevance":
        store.items.push(unextracted);
        entry.outcome = "dropped_relevance";
        entry.detail = mentionsJuvenile(item) ? "Not relevant" : a.reason;
        continue;
      case "needs_review":
        store.items.push({ ...unextracted, needs_review: a.reason });
        entry.outcome = "needs_review";
        entry.detail = a.reason;
        continue;
      case "ai_error":
        // Not stored, so the next run tries it again.
        entry.outcome = "ai_error";
        entry.detail = `${a.reason}. Not saved; it will be retried next run.`;
        continue;
    }

    const { facts, evidence, problems } = a;
    entry.quote_problems = problems;

    // Juvenile court: drop at the gate and never store the minor's name.
    if (facts.juvenile_court === "yes") {
      store.items.push({ ...item, url: redactedUrl(item.url), title: "Juvenile case (removed)", excerpt: "[Removed: juvenile court case]" });
      entry.title = "Juvenile case (removed)";
      entry.outcome = "dropped_gate_juvenile";
      entry.detail = "Handled in juvenile court. Dropped at the gate; the minor's name was not stored.";
      entry.quote_problems = [];
      continue;
    }

    // Acquitted or dismissed: keep only a minimal key so it is not ingested again.
    const key = blockingKey(facts);
    if (facts.status === "acquitted_or_dismissed") {
      const match = matchFor(facts, item);
      if (match) store.cases = store.cases.filter((c) => c.id !== match.id);
      if (key) {
        store.blocked_keys.push({
          key, state: facts.state ?? null, reason: "Acquitted or dismissed",
          created_at: new Date().toISOString(),
        });
      }
      store.items.push({ ...item, url: redactedUrl(item.url), title: "Acquitted case (removed)", excerpt: "[Removed: acquitted or dismissed]" });
      entry.title = "Acquitted case (removed)";
      entry.outcome = "blocked_acquitted";
      entry.detail = "Acquitted or dismissed. Reduced to a minimal blocking key; details deleted.";
      entry.quote_problems = [];
      continue;
    }
    if (key && store.blocked_keys.some((b) => b.key === key)) {
      entry.outcome = "blocked_acquitted";
      entry.detail = "Matches a blocked (acquitted) case. Skipped.";
      entry.quote_problems = [];
      continue;
    }

    item.extraction = { facts, evidence };
    store.items.push(item);
    const itemsById = Object.fromEntries(store.items.map((i) => [i.id, i]));
    const fields = Object.keys(evidence.reduce<Record<string, true>>((m, e) => ((m[e.field] = true), m), {}));

    // 6. Merge
    const match = matchFor(facts, item);
    if (match) {
      const before = evaluateCase(match, now).score;
      mergeItemIntoCase(match, facts, evidence, item, itemsById);
      const after = evaluateCase(match, now).score;
      entry.outcome = "merged";
      entry.case_id = match.id;
      entry.detail = `Merged into existing case (${primarySuspect(match.facts)?.name ?? match.id})`;
      audit("extraction", match.id, { item_id: item.id, fields_with_quotes: fields, quote_problems: problems.length });
      if (before !== after) audit("score_change", match.id, { item_id: item.id, before, after });
    } else {
      const id = `case-${String(store.cases.length + 1).padStart(3, "0")}-${item.id.slice(4)}`;
      const record = newCaseFromItem(id, facts, evidence, item);
      store.cases.push(record);
      entry.outcome = "new_case";
      entry.case_id = id;
      entry.detail = `New case: ${primarySuspect(record.facts)?.name ?? "unknown suspect"}`;
      audit("extraction", id, { item_id: item.id, fields_with_quotes: fields, quote_problems: problems.length });
      audit("score_change", id, { item_id: item.id, before: null, after: evaluateCase(record, now).score });
    }
  }

  // Phase-3 check, simulated in demo mode only: YouTube coverage for cases not checked yet.
  if (meta.mode !== "live") {
    for (const c of store.cases) {
      if (c.youtube_coverage !== null) continue;
      const name = primarySuspect(c.facts)?.name;
      c.youtube_coverage = (name && MOCK_YOUTUBE[name]) || [];
    }
  }

  const run: Run = {
    id: `run-${store.runs.length + 1}`,
    started_at,
    finished_at: new Date().toISOString(),
    items_in: meta.items_in,
    log,
    mode: meta.mode,
  };
  store.runs.unshift(run);
  store.audit_log.push({
    at: run.finished_at, actor: "system", action: "pipeline_run",
    detail: { run_id: run.id, items_in: run.items_in, cases: store.cases.length },
  });
  return run;
}

export async function runPipeline(
  store: Store,
  incoming: PipelineInput[],
  ai: { relevance: RelevanceFilter; extract: Extractor } = { relevance: mockRelevance, extract: mockExtractor },
  opts: { concurrency?: number; errors?: AiErrorKinds; mode?: Run["mode"] } = {},
): Promise<Run> {
  const started_at = new Date().toISOString();
  const analyzed = await analyzeItems(store, incoming, ai, opts);
  return applyAnalyses(store, analyzed, { items_in: incoming.length, started_at, mode: opts.mode ?? "demo" });
}

export function mockBatch(batch: "initial" | "recheck"): PipelineInput[] {
  return MOCK_ITEMS.filter((m) => m.batch === batch).map((m) => ({
    item: { ...m.item, collector: "mock" as const },
    text: m.text,
  }));
}
