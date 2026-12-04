// Read helpers used by pages and the CSV export. Everything is evaluated fresh on each request.
import { connection } from "next/server";
import { cache } from "react";
import { evaluateCase } from "./pipeline/evaluate";
import { dataMode, readStore, type Collection, type DataMode } from "./store";
import type { EvaluatedCase, ListName, Store } from "./types";

export const PAGE_SIZE = 10;

/**
 * Page numbers to show for page `page` of `pages`: the first, the last, and two either side of the
 * current one; null marks a gap ("…"). E.g. page 7 of 15 → 1 … 5 6 7 8 9 … 15.
 */
export function pageWindow(page: number, pages: number): (number | null)[] {
  const out: (number | null)[] = [];
  for (let p = 1; p <= pages; p++) {
    if (p === 1 || p === pages || Math.abs(p - page) <= 2) out.push(p);
    else if (out.at(-1) !== null) out.push(null);
  }
  return out;
}

export interface ListQuery {
  state?: string;
  status?: string;
  bucket?: string;
  q?: string;
  sort?: "score" | "case" | "state" | "agency" | "updated" | "verify";
  dir?: "asc" | "desc";
  page?: number;
}

export function parseListQuery(sp: Record<string, string | string[] | undefined>): ListQuery {
  const one = (k: string) => {
    const v = sp[k];
    return (Array.isArray(v) ? v[0] : v) || undefined;
  };
  const sort = one("sort");
  return {
    state: one("state"),
    status: one("status"),
    bucket: one("bucket"),
    q: one("q"),
    sort: sort === "case" || sort === "state" || sort === "agency" || sort === "updated" || sort === "verify" ? sort : "score",
    dir: one("dir") === "asc" ? "asc" : "desc",
    page: Math.max(1, Number(one("page")) || 1),
  };
}

// One read per collection per request: the layout and the page share it (React cache).
const readPart = cache(async <K extends Collection>(mode: DataMode, part: K): Promise<Store[K]> => (await readStore(mode, [part]))[part]);

/**
 * Loads the collections a page needs (default: just the cases). Read-only: the other collections
 * come back empty, so never pass this store to writeStore; use mutateStore for changes.
 */
export async function loadAll(parts: readonly Collection[] = ["cases"]): Promise<{ store: Store; cases: EvaluatedCase[]; mode: DataMode }> {
  await connection(); // always read fresh data at request time
  const mode = dataMode();
  const get = <K extends Collection>(k: K): Promise<Store[K]> => (parts.includes(k) ? readPart(mode, k) : Promise.resolve([] as unknown as Store[K]));
  const [cases, items, runs, audit_log, blocked_keys] = await Promise.all([
    get("cases"), get("items"), get("runs"), get("audit_log"), get("blocked_keys"),
  ]);
  const store: Store = { version: 1, cases, items, runs, audit_log, blocked_keys };
  const now = new Date();
  return { store, cases: cases.map((r) => evaluateCase(r, now)), mode };
}

/** The case a merged-away case now lives in (following later merges), from the audit log; null if none. */
export function mergedInto(auditLog: Store["audit_log"], id: string): string | null {
  let current = id;
  const seen = new Set<string>([id]);
  for (;;) {
    const entry = auditLog.findLast((a) => a.action === "merge" && [a.detail?.merged_from].flat().includes(current));
    if (!entry?.case_id || seen.has(entry.case_id)) break;
    current = entry.case_id;
    seen.add(current);
  }
  return current === id ? null : current;
}

/** The data mode, read at request time (the layout shell is prerendered). */
export async function currentMode(): Promise<DataMode> {
  await connection();
  return dataMode();
}

export function countByList(cases: EvaluatedCase[]): Record<ListName, number> {
  const out: Record<ListName, number> = { ready: 0, watchlist: 0, archive: 0 };
  for (const c of cases) out[c.list]++;
  return out;
}

export function filterAndSort(cases: EvaluatedCase[], list: ListName, q: ListQuery): EvaluatedCase[] {
  const needle = q.q?.toLowerCase().trim();
  const rows = cases.filter((c) => {
    if (c.list !== list) return false;
    if (q.state && c.facts.state !== q.state) return false;
    if (q.status && c.facts.status !== q.status) return false;
    if (q.bucket && c.bucket !== q.bucket) return false;
    if (needle) {
      const hay = [
        ...c.facts.suspects.map((s) => s.name),
        ...c.facts.victims.map((v) => v.name ?? ""),
        c.facts.investigating_agency ?? "",
        c.facts.city ?? "",
        c.hook,
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });

  const sign = q.dir === "asc" ? 1 : -1;
  return rows.sort((a, b) => {
    // Cases outside the date windows always sort below the others.
    const flagged = Number(a.date_flags.length > 0) - Number(b.date_flags.length > 0);
    if (flagged !== 0) return flagged;
    switch (q.sort) {
      case "case": // by the suspect's name
        return sign * (a.primary_suspect?.name ?? "").localeCompare(b.primary_suspect?.name ?? "");
      case "state":
        return sign * (a.facts.state ?? "").localeCompare(b.facts.state ?? "");
      case "agency":
        return sign * (a.facts.investigating_agency ?? "").localeCompare(b.facts.investigating_agency ?? "");
      case "updated":
        return sign * a.record.updated_at.localeCompare(b.record.updated_at);
      case "verify":
        return sign * (a.to_verify.length - b.to_verify.length);
      default:
        return sign * (a.score - b.score) || b.signals_known - a.signals_known;
    }
  });
}

export function statesIn(cases: EvaluatedCase[]): string[] {
  return Array.from(new Set(cases.map((c) => c.facts.state).filter(Boolean) as string[])).sort();
}
