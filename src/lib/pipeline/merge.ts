// Stage 6: attach an item to an existing case, or start a new one.
// Match = similar primary-suspect name + same state + (similar victim name OR same crime date).
// When sources disagree: court/prosecutor beat news, news beats police.
// For status, the most recent dated source wins. Every source is kept.
import { emptyFacts, isKnownValue } from "../facts";
import type {
  CaseFacts,
  CaseRecord,
  ExtractedEvidence,
  FactKey,
  FieldEvidence,
  Item,
  SourceType,
  Suspect,
  Victim,
} from "../types";

export const NAME_MATCH_THRESHOLD = 0.6;

const SOURCE_PRIORITY: Record<SourceType, number> = {
  court: 3,
  prosecutor: 3,
  news: 2,
  police: 1,
};

export function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z\s-]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function trigrams(s: string): Set<string> {
  const padded = `  ${normalizeName(s)} `;
  const out = new Set<string>();
  for (let i = 0; i < padded.length - 2; i++) out.add(padded.slice(i, i + 3));
  return out;
}

/** Trigram similarity, the same idea as Postgres pg_trgm similarity(). */
export function nameSimilarity(a: string, b: string): number {
  const ta = trigrams(a);
  const tb = trigrams(b);
  let shared = 0;
  for (const t of ta) if (tb.has(t)) shared++;
  const union = ta.size + tb.size - shared;
  return union === 0 ? 0 : shared / union;
}

export function primarySuspect(facts: Pick<CaseFacts, "suspects">): Suspect | null {
  return facts.suspects.find((s) => s.role === "primary") ?? facts.suspects[0] ?? null;
}

// ---- Matching rules (automatic merge) ----
// Two records describe the same case when the primary suspect's name matches and nothing
// contradicts it, plus either something corroborates it (a victim name or the crime date) or the
// suspect's full name is identical and the articles are close in time.
//   Name:     trigram similarity >= 0.6, or the same first and last name (middle names ignored);
//             "Jr." vs "Sr." never matches.
//   Conflict: both states known and different; both have named victims and none match; both crime
//             dates known and not compatible ("2024-03" fits "2024-03-05", "2023" does not).
// A missing state is not a conflict: the AI sometimes cannot tell the state from one article.

const SUFFIXES = new Set(["jr", "sr", "ii", "iii", "iv"]);
/** Days between article dates within which an identical full name alone is enough to merge. */
export const SAME_NAME_WINDOW_DAYS = 90;

function nameTokens(name: string): { core: string[]; suffix: string | null } {
  const all = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "") // accents: José -> Jose
    .replace(/["\u201c\u201d(][^"\u201c\u201d()]*["\u201c\u201d)]/g, " ") // nicknames: Christopher "Gremlin" Nuccio
    .replace(/[^a-z\s-]/g, "")
    .split(/[\s-]+/)
    .filter(Boolean);
  const suffix = all.find((t) => SUFFIXES.has(t)) ?? null;
  return { core: all.filter((t) => !SUFFIXES.has(t)), suffix };
}

/** "exact": same name and suffix; "similar": likely the same person; null: different people. */
export function suspectNameRelation(a: string, b: string): "exact" | "similar" | null {
  const ta = nameTokens(a);
  const tb = nameTokens(b);
  if (!ta.core.length || !tb.core.length) return null;
  if (ta.suffix && tb.suffix && ta.suffix !== tb.suffix) return null;
  if (ta.core.join(" ") === tb.core.join(" ") && ta.suffix === tb.suffix) return "exact";
  if (nameSimilarity(a, b) >= NAME_MATCH_THRESHOLD) return "similar";
  const firstLast = ta.core.length >= 2 && tb.core.length >= 2 && ta.core[0] === tb.core[0] && ta.core.at(-1) === tb.core.at(-1);
  return firstLast ? "similar" : null;
}

/** Same person: similar names, or every word of the shorter name is in the longer one ("Ashley" / "Ashley Flynn"). */
function personNamesMatch(a: string, b: string): boolean {
  if (nameSimilarity(a, b) >= NAME_MATCH_THRESHOLD) return true;
  const [short, long] = [nameTokens(a).core, nameTokens(b).core].sort((x, y) => x.length - y.length);
  return short.length > 0 && short.every((t) => long.includes(t));
}

type Relation = "match" | "conflict" | "none";

function victimRelation(a: Victim[], b: Victim[]): Relation {
  const na = a.filter((v) => v.name?.trim());
  const nb = b.filter((v) => v.name?.trim());
  if (!na.length || !nb.length) return "none";
  return na.some((v) => nb.some((w) => personNamesMatch(v.name!, w.name!))) ? "match" : "conflict";
}

/** Two partial dates agree when one is a prefix of the other ("2024" and "2024-03-05"). */
function datesAgree(a: string, b: string): boolean {
  return a.startsWith(b) || b.startsWith(a);
}

function dateRelation(a: string | null | undefined, b: string | null | undefined): Relation {
  if (!a || !b) return "none";
  return datesAgree(a, b) ? "match" : "conflict";
}

/** Days between two date ranges (0 if they overlap). */
function daysApart(a: [string, string], b: [string, string]): number {
  const t = (s: string) => Date.parse(s.length === 10 ? `${s}T00:00:00Z` : s);
  const gap = Math.max(t(b[0]) - t(a[1]), t(a[0]) - t(b[1]), 0);
  return gap / 86_400_000;
}

export interface MatchResult {
  why: string;
  /** "corroborated" (victim or date) or "same_name" (identical full name, close in time). */
  strength: "corroborated" | "same_name";
}

/**
 * Do `incoming` facts describe the same case as `existing`? `dates` are the article dates of each
 * side ([earliest, latest]), used only by the identical-name rule.
 */
export function factsMatch(
  incoming: Partial<CaseFacts>,
  existing: Pick<CaseFacts, "suspects" | "victims" | "state" | "crime_date">,
  dates?: { incoming: [string, string]; existing: [string, string] },
): MatchResult | null {
  const a = incoming.suspects ? primarySuspect({ suspects: incoming.suspects }) : null;
  const b = primarySuspect(existing);
  if (!a?.name || !b?.name) return null;
  const name = suspectNameRelation(a.name, b.name);
  if (!name) return null;
  if (incoming.state && existing.state && incoming.state !== existing.state) return null;
  const victims = victimRelation(incoming.victims ?? [], existing.victims);
  const date = dateRelation(incoming.crime_date, existing.crime_date);
  if (victims === "conflict" || date === "conflict") return null;
  if (victims === "match") return { why: "suspect and victim match", strength: "corroborated" };
  if (date === "match") return { why: "suspect and crime date match", strength: "corroborated" };
  if (name === "exact" && nameTokens(a.name).core.length >= 2 && dates && daysApart(dates.incoming, dates.existing) <= SAME_NAME_WINDOW_DAYS) {
    return { why: `identical suspect name, articles within ${SAME_NAME_WINDOW_DAYS} days`, strength: "same_name" };
  }
  return null;
}

/** Why two records cannot be the same case, or null if nothing contradicts it. */
export function factsConflict(
  a: Pick<CaseFacts, "suspects" | "victims" | "state" | "crime_date">,
  b: Pick<CaseFacts, "suspects" | "victims" | "state" | "crime_date">,
): string | null {
  const sa = primarySuspect(a)?.name;
  const sb = primarySuspect(b)?.name;
  if (!sa || !sb || !suspectNameRelation(sa, sb)) return `different suspects (${sa ?? "?"} / ${sb ?? "?"})`;
  if (a.state && b.state && a.state !== b.state) return `different states (${a.state} / ${b.state})`;
  if (victimRelation(a.victims, b.victims) === "conflict") return "different victims";
  if (dateRelation(a.crime_date, b.crime_date) === "conflict") return `different crime dates (${a.crime_date} / ${b.crime_date})`;
  return null;
}

/** The existing case an item belongs to: a corroborated match first, then an identical-name match. */
export function findMatchingCase(
  cases: CaseRecord[],
  facts: Partial<CaseFacts>,
  publishedAt?: string,
): CaseRecord | null {
  let sameName: CaseRecord | null = null;
  for (const c of cases) {
    const dates = publishedAt ? { incoming: [publishedAt, publishedAt] as [string, string], existing: [c.created_at, c.updated_at] as [string, string] } : undefined;
    const m = factsMatch(facts, c.facts, dates);
    if (m?.strength === "corroborated") return c;
    if (m && !sameName) sameName = c;
  }
  return sameName;
}

/**
 * Weekly re-check: an item found by searching for one Watchlist case's suspect. It joins that case
 * when the suspect name matches and nothing contradicts it (state, a named victim, the crime date).
 * Unlike findMatchingCase, a missing victim name or date is allowed: sentencing articles often omit
 * them. A same-name stranger is kept apart by the state, victim and date checks.
 */
export function findHintedCase(
  cases: CaseRecord[],
  facts: Partial<CaseFacts>,
  hintCaseId: string,
): CaseRecord | null {
  const c = cases.find((x) => x.id === hintCaseId);
  const suspect = facts.suspects ? primarySuspect({ suspects: facts.suspects }) : null;
  const other = c ? primarySuspect(c.facts) : null;
  if (!c || !suspect?.name || !other?.name) return null;
  if (!suspectNameRelation(other.name, suspect.name)) return null;
  if (facts.state && c.facts.state && facts.state !== c.facts.state) return null;
  if (victimRelation(facts.victims ?? [], c.facts.victims) === "conflict") return null;
  if (dateRelation(facts.crime_date, c.facts.crime_date) === "conflict") return null;
  return c;
}

function mergePeople<T extends Suspect | Victim>(current: T[], incoming: T[]): T[] {
  const out = current.map((p) => ({ ...p }));
  for (const person of incoming) {
    const existing = out.find(
      (p) =>
        p.name &&
        person.name &&
        nameSimilarity(p.name, person.name) >= NAME_MATCH_THRESHOLD,
    );
    if (!existing) {
      out.push({ ...person });
      continue;
    }
    for (const [k, v] of Object.entries(person)) {
      const key = k as keyof T;
      if (!isKnownValue(existing[key]) && isKnownValue(v)) existing[key] = v as T[keyof T];
    }
  }
  return out;
}

/**
 * Rebuilds a case from a set of items (used by manual merge and split).
 * Reviewer data (decision, overrides, checklist, notes) is kept from `base`.
 */
export function rebuildCase(base: CaseRecord, items: Item[]): CaseRecord {
  const sorted = items
    .filter((i) => i.extraction)
    .sort((a, b) => a.published_at.localeCompare(b.published_at));
  if (sorted.length === 0) throw new Error("A case needs at least one item");
  const itemsById = Object.fromEntries(sorted.map((i) => [i.id, i]));
  const [first, ...rest] = sorted;
  const fresh = newCaseFromItem(base.id, first.extraction!.facts, first.extraction!.evidence, first);
  for (const item of rest) {
    mergeItemIntoCase(fresh, item.extraction!.facts, item.extraction!.evidence, item, itemsById);
  }
  return {
    ...fresh,
    overrides: base.overrides,
    decision: base.decision,
    reject_reason: base.reject_reason,
    notes: base.notes,
    second_pass: base.second_pass,
    youtube_coverage: base.youtube_coverage,
    // The hook is shown only while its facts_key still matches, so keeping it is safe.
    ...(base.hook ? { hook: base.hook } : {}),
    ...(base.rechecked_at ? { rechecked_at: base.rechecked_at } : {}),
    created_at: base.created_at < fresh.created_at ? base.created_at : fresh.created_at,
  };
}

/** Creates a new case record from one item's verified extraction. */
export function newCaseFromItem(
  id: string,
  facts: Partial<CaseFacts>,
  evidence: ExtractedEvidence[],
  item: Item,
): CaseRecord {
  const record: CaseRecord = {
    id,
    facts: emptyFacts(),
    evidence: {},
    item_ids: [],
    status_history: [],
    overrides: {},
    youtube_coverage: null,
    decision: null,
    reject_reason: null,
    notes: null,
    second_pass: {},
    created_at: item.published_at,
    updated_at: item.published_at,
  };
  mergeItemIntoCase(record, facts, evidence, item, {});
  return record;
}

/**
 * Merges one item's facts into a case in place.
 * `itemsById` is used to look up the source type/date of facts already on the case.
 */
export function mergeItemIntoCase(
  record: CaseRecord,
  facts: Partial<CaseFacts>,
  evidence: ExtractedEvidence[],
  item: Item,
  itemsById: Record<string, Item>,
): void {
  const incomingPriority = SOURCE_PRIORITY[item.source_type];

  const currentSource = (field: FactKey): Item | undefined => {
    const first = record.evidence[field]?.[0];
    return first ? itemsById[first.item_id] : undefined;
  };

  const target = record.facts as unknown as Record<string, unknown>;
  for (const [k, value] of Object.entries(facts)) {
    const field = k as FactKey;
    if (!isKnownValue(value)) continue;

    if (field === "suspects" || field === "victims") {
      target[field] = mergePeople(
        record.facts[field] as (Suspect | Victim)[],
        value as (Suspect | Victim)[],
      );
      continue;
    }
    if (field === "contradicting_evidence" || field === "other_recordings") {
      target[field] = Array.from(
        new Set([...(record.facts[field] as string[]), ...(value as string[])]),
      );
      continue;
    }

    const current = target[field];
    let replace = !isKnownValue(current);
    if (!replace) {
      const src = currentSource(field);
      if (field === "status") {
        // Most recent dated source wins for status.
        replace = !src || item.published_at >= src.published_at;
      } else {
        replace = !src || incomingPriority > SOURCE_PRIORITY[src.source_type];
      }
    }
    if (replace) target[field] = value;
  }

  // Keep every quote; quotes for the value currently shown go first (in their original order).
  const byField = new Map<FactKey, FieldEvidence[]>();
  for (const ev of evidence) {
    const fe: FieldEvidence = { ...ev, url: item.url, item_id: item.id, publisher: item.publisher };
    byField.set(ev.field, [...(byField.get(ev.field) ?? []), fe]);
  }
  for (const [field, fresh] of byField) {
    const list = record.evidence[field] ?? [];
    const valueCameFromThisItem =
      JSON.stringify(record.facts[field]) === JSON.stringify(facts[field]);
    record.evidence[field] = valueCameFromThisItem ? [...fresh, ...list] : [...list, ...fresh];
  }

  if (facts.status && facts.status !== "unknown") {
    record.status_history.push({
      status: facts.status,
      source_item_id: item.id,
      source_date: item.published_at,
    });
    record.status_history.sort((a, b) => a.source_date.localeCompare(b.source_date));
  }
  if (!record.item_ids.includes(item.id)) record.item_ids.push(item.id);
  if (item.published_at > record.updated_at) record.updated_at = item.published_at;
}
