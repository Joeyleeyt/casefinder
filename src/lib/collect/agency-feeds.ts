// Prosecutor (and later police/sheriff) press-release feeds from config/agencies.json.
import type { Agency } from "../config";
import { parseFeedDate } from "./dates";
import { looksLikeFeed, parseFeed } from "./feed";
import type { RobotsCache } from "./fetch-article";
import { DomainLimiter, fetchWithTimeout } from "./http";
import type { CollectedItem, CollectorResult, FetchFn } from "./types";

export async function collectAgencyFeeds(
  agencies: Agency[],
  opts: {
    states?: string[];
    maxAgeDays: number;
    fetchFn?: FetchFn;
    limiter?: DomainLimiter;
    robots?: RobotsCache;
    now?: Date;
  },
): Promise<CollectorResult> {
  const items: CollectedItem[] = [];
  const notes: string[] = [];
  const now = opts.now ?? new Date();
  const cutoff = now.getTime() - opts.maxAgeDays * 86_400_000;

  for (const a of agencies) {
    if (opts.states && !opts.states.includes(a.state)) continue;
    try {
      if (opts.robots && !(await opts.robots.allowed(a.feed_url))) {
        notes.push(`${a.name}: feed disallowed by robots.txt, skipped`);
        continue;
      }
      await opts.limiter?.wait(a.feed_url);
      const res = await fetchWithTimeout(opts.fetchFn ?? fetch, a.feed_url, { timeoutMs: 20_000 });
      const body = await res.text();
      if (!res.ok || !looksLikeFeed(body)) {
        notes.push(`${a.name}: feed ${res.ok ? "is not RSS/Atom" : `HTTP ${res.status}`}`);
        continue;
      }
      for (const e of parseFeed(body)) {
        const published = parseFeedDate(e.published, now);
        if (!e.link || !e.title || Date.parse(published) < cutoff) continue;
        items.push({
          url: e.link,
          title: e.title,
          publisher: a.name,
          published_at: published,
          source_type: a.type === "prosecutor" ? "prosecutor" : "police",
          state: a.state,
          snippet: e.description.slice(0, 300) || undefined,
          collector: "agency",
        });
      }
    } catch (e) {
      notes.push(`${a.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { items, notes };
}
