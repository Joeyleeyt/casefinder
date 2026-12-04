// News collection: Serper first; if Serper fails (auth/credit, 429, 5xx, network), switch to
// Google News RSS for the rest of the run and say so in the log. Serper calls are capped per run.
//
// Order: query by query across all states (broad queries first, then precise), so the call cap
// cuts the last queries everywhere instead of skipping whole states.
// Backfill (sinceDays > 1): a wider Serper time window, and extra result pages (Serper's `page`
// parameter) for searches whose previous page came back full, while calls remain under the cap.
import { googleNewsRss } from "./google-news-rss";
import { DomainLimiter } from "./http";
import { SERPER_PAGE_SIZE, SerperError, serperNews, shouldFallBack } from "./serper";
import type { CollectedItem, CollectorResult, FetchFn, QueryGroup } from "./types";
import { stateName } from "./us-states";

export interface NewsQuery {
  text: string;
  group: QueryGroup;
}

export interface NewsResult extends CollectorResult {
  serperCalls: number;
  usedRss: boolean;
  /** Raw results per query text (all states and pages, before dedupe). */
  byQuery: Record<string, number>;
}

/** Serper/Google `tbs` window that covers `days`; results are then trimmed to exactly `days`. */
export function tbsForDays(days: number): string {
  if (days <= 1) return "qdr:d";
  if (days <= 7) return "qdr:w";
  if (days <= 31) return "qdr:m";
  return "qdr:y";
}

export async function collectNews(opts: {
  queries: NewsQuery[];
  states: string[];
  maxSerperCalls: number;
  serperApiKey: string | undefined;
  /** Look-back window in days. Default 1 (past day, no extra pages). */
  sinceDays?: number;
  /** Max result pages per query and state during a backfill. Default 1. */
  maxPages?: number;
  fetchFn?: FetchFn;
  limiter?: DomainLimiter;
  now?: Date;
}): Promise<NewsResult> {
  const now = opts.now ?? new Date();
  const sinceDays = opts.sinceDays ?? 1;
  const backfill = sinceDays > 1;
  const tbs = tbsForDays(sinceDays);
  const maxPages = backfill ? Math.max(1, opts.maxPages ?? 1) : 1;
  const items: CollectedItem[] = [];
  const notes: string[] = [];
  const byQuery: Record<string, number> = {};
  let serperCalls = 0;
  let usedRss = false;
  let skipped = 0;

  const switchToRss = (why: string) => {
    usedRss = true;
    notes.push(why);
  };
  if (!opts.serperApiKey) switchToRss("SERPER_API_KEY is not set, using Google News RSS");

  const ordered = [...opts.queries.filter((q) => q.group === "broad"), ...opts.queries.filter((q) => q.group !== "broad")];
  const combos = ordered.flatMap((query) => opts.states.map((state) => ({ query, state, full: true })));
  const add = (combo: (typeof combos)[number], found: CollectedItem[]) => {
    byQuery[combo.query.text] = (byQuery[combo.query.text] ?? 0) + found.length;
    for (const f of found) items.push({ ...f, query: combo.query.text, query_group: combo.query.group });
  };

  for (let page = 1; page <= maxPages; page++) {
    for (const combo of combos) {
      if (page > 1 && (usedRss || !combo.full)) continue; // RSS has no pages; stop paging a short page
      const q = `${combo.query.text} ${stateName(combo.state)}`;
      if (!usedRss) {
        if (serperCalls >= opts.maxSerperCalls) {
          if (page === 1) skipped++;
          continue;
        }
        serperCalls++;
        try {
          const found = await serperNews(q, { apiKey: opts.serperApiKey!, fetchFn: opts.fetchFn, state: combo.state, now, tbs, page });
          combo.full = found.length >= SERPER_PAGE_SIZE;
          add(combo, found);
          continue;
        } catch (e) {
          if (!(e instanceof SerperError)) throw e;
          combo.full = false;
          if (!shouldFallBack(e)) {
            notes.push(`Serper query failed (${e.status}): "${q}"${page > 1 ? ` page ${page}` : ""}. ${e.message}`);
            continue;
          }
          switchToRss(`Serper failed (${e.status ?? "network error"}), using Google News RSS`);
          if (page > 1) continue;
        }
      }
      try {
        add(combo, await googleNewsRss(q, { fetchFn: opts.fetchFn, limiter: opts.limiter, state: combo.state, now, days: sinceDays }));
      } catch (e) {
        notes.push(`Google News RSS failed for "${q}": ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }
  if (skipped) notes.push(`Serper call cap reached (${opts.maxSerperCalls} per run); ${skipped} query/state searches were skipped`);

  // The tbs windows are coarse (week, month): keep only items inside the requested window.
  if (backfill) {
    const cutoff = now.getTime() - sinceDays * 86_400_000;
    const before = items.length;
    const inWindow = items.filter((i) => Date.parse(i.published_at) >= cutoff);
    if (inWindow.length < before) notes.push(`${before - inWindow.length} results older than ${sinceDays} days were dropped`);
    return { items: inWindow, notes, serperCalls, usedRss, byQuery };
  }
  return { items, notes, serperCalls, usedRss, byQuery };
}
