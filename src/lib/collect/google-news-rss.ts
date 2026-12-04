// Google News RSS: backup only, used when Serper fails.
// Links are news.google.com redirect URLs; fetch-article.ts tries to follow them, and marks the
// item "text unavailable" when the final URL is still on news.google.com.
import { parseFeedDate } from "./dates";
import { parseFeed } from "./feed";
import { DomainLimiter, fetchWithTimeout } from "./http";
import type { CollectedItem, FetchFn } from "./types";

export function googleNewsRssUrl(query: string, days = 1): string {
  const q = encodeURIComponent(`${query} when:${Math.max(1, Math.round(days))}d`);
  return `https://news.google.com/rss/search?q=${q}&hl=en-US&gl=US&ceid=US:en`;
}

export async function googleNewsRss(
  query: string,
  opts: { fetchFn?: FetchFn; limiter?: DomainLimiter; state?: string | null; now?: Date; days?: number },
): Promise<CollectedItem[]> {
  const url = googleNewsRssUrl(query, opts.days);
  await opts.limiter?.wait(url);
  const res = await fetchWithTimeout(opts.fetchFn ?? fetch, url, { timeoutMs: 20_000 });
  if (!res.ok) throw new Error(`Google News RSS HTTP ${res.status}`);
  const now = opts.now ?? new Date();
  return parseFeed(await res.text())
    .filter((e) => e.title && e.link)
    .map((e) => {
      const publisher = e.source || "Unknown";
      // Titles come as "Headline - Publisher".
      const suffix = ` - ${publisher}`;
      const title = e.title.endsWith(suffix) ? e.title.slice(0, -suffix.length) : e.title;
      return {
        url: e.link,
        title,
        publisher,
        published_at: parseFeedDate(e.published, now),
        source_type: "news" as const,
        state: opts.state ?? null,
        collector: "rss" as const,
      };
    });
}
