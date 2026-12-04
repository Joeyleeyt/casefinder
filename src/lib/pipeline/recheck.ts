// Weekly re-check (spec section 10): for each Watchlist case, search the news for
//   "<suspect name>" (sentenced OR guilty OR plea OR verdict) <state>
// New items then go through the normal pipeline and merge into the case (findHintedCase), so a
// sentencing article moves the case to Ready within one re-check.
import { googleNewsRss } from "../collect/google-news-rss";
import type { DomainLimiter } from "../collect/http";
import { tbsForDays } from "../collect/news";
import { SerperError, serperNews, shouldFallBack } from "../collect/serper";
import type { CollectedItem, FetchFn } from "../collect/types";
import { stateName } from "../collect/us-states";
import { applyOverrides, evaluateCase } from "./evaluate";
import { primarySuspect } from "./merge";
import type { Store } from "../types";

export interface RecheckTarget {
  case_id: string;
  suspect: string;
  state: string;
  query: string;
  rechecked_at: string | null;
}

export function recheckQuery(suspect: string, state: string): string {
  return `"${suspect.replace(/"/g, "")}" (sentenced OR guilty OR plea OR verdict) ${stateName(state)}`;
}

/**
 * Watchlist cases with a named suspect and a state, never-checked and longest-unchecked first,
 * so a search cap rotates through all of them over the weeks.
 */
export function recheckTargets(store: Pick<Store, "cases">, now: Date = new Date()): RecheckTarget[] {
  const out: RecheckTarget[] = [];
  for (const record of store.cases) {
    if (record.decision === "rejected") continue;
    if (evaluateCase(record, now).list !== "watchlist") continue;
    const facts = applyOverrides(record);
    const suspect = primarySuspect(facts)?.name?.trim();
    if (!suspect || !facts.state) continue;
    out.push({
      case_id: record.id,
      suspect,
      state: facts.state,
      query: recheckQuery(suspect, facts.state),
      rechecked_at: record.rechecked_at ?? null,
    });
  }
  return out.sort((a, b) => (a.rechecked_at ?? "").localeCompare(b.rechecked_at ?? "") || a.case_id.localeCompare(b.case_id));
}

export interface RecheckCollectResult {
  items: CollectedItem[];
  notes: string[];
  serperCalls: number;
  usedRss: boolean;
  /** Raw results per searched case. */
  byCase: Record<string, number>;
  /** Cases that were searched (the cap may leave some for next week). */
  searched: string[];
}

/** One search per target, up to the cap. Serper first; Google News RSS if Serper fails. */
export async function collectRecheck(
  targets: RecheckTarget[],
  opts: {
    serperApiKey: string | undefined;
    maxSerperCalls: number;
    sinceDays: number;
    fetchFn?: FetchFn;
    limiter?: DomainLimiter;
    now?: Date;
  },
): Promise<RecheckCollectResult> {
  const now = opts.now ?? new Date();
  const out: RecheckCollectResult = { items: [], notes: [], serperCalls: 0, usedRss: !opts.serperApiKey, byCase: {}, searched: [] };
  if (!opts.serperApiKey) out.notes.push("SERPER_API_KEY is not set, using Google News RSS");

  const add = (t: RecheckTarget, found: CollectedItem[]) => {
    out.byCase[t.case_id] = found.length;
    out.searched.push(t.case_id);
    for (const f of found) out.items.push({ ...f, state: f.state ?? t.state, query: t.query, query_group: "recheck", recheck_case_id: t.case_id });
  };

  let skipped = 0;
  for (const t of targets) {
    if (!out.usedRss) {
      if (out.serperCalls >= opts.maxSerperCalls) {
        skipped++;
        continue;
      }
      out.serperCalls++;
      try {
        add(t, await serperNews(t.query, { apiKey: opts.serperApiKey!, fetchFn: opts.fetchFn, state: t.state, now, tbs: tbsForDays(opts.sinceDays) }));
        continue;
      } catch (e) {
        if (!(e instanceof SerperError)) throw e;
        if (!shouldFallBack(e)) {
          out.notes.push(`Serper query failed (${e.status}) for ${t.case_id}: ${e.message}`);
          continue;
        }
        out.usedRss = true;
        out.notes.push(`Serper failed (${e.status ?? "network error"}), using Google News RSS`);
      }
    }
    try {
      add(t, await googleNewsRss(t.query, { fetchFn: opts.fetchFn, limiter: opts.limiter, state: t.state, now, days: opts.sinceDays }));
    } catch (e) {
      out.notes.push(`Google News RSS failed for ${t.case_id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (skipped) out.notes.push(`Re-check search cap reached (${opts.maxSerperCalls}); ${skipped} case(s) wait for the next re-check`);
  return out;
}
