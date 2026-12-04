// URL normalization and duplicate detection.
import { createHash } from "node:crypto";
import type { CollectedItem } from "./types";

const TRACKING = /^(utm_.*|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|ocid|cmpid|oc|ref|ref_src|smid|taid|_ga|igshid|mibextid|at_medium|at_campaign|sr_share)$/i;

/** Lowercase host without "www.", no tracking params, no fragment, no trailing slash, any protocol. */
export function normalizeUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return raw.trim().toLowerCase();
  }
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  const params = [...u.searchParams.entries()].filter(([k]) => !TRACKING.test(k)).sort(([a], [b]) => a.localeCompare(b));
  const query = params.length ? `?${new URLSearchParams(params).toString()}` : "";
  const path = u.pathname.length > 1 ? u.pathname.replace(/\/+$/, "") : "";
  const port = u.port && u.port !== "80" && u.port !== "443" ? `:${u.port}` : "";
  return `${host}${port}${path}${query}`;
}

export function urlHash(raw: string): string {
  return createHash("sha256").update(normalizeUrl(raw)).digest("hex").slice(0, 16);
}

/**
 * Juvenile-court and acquitted items keep no readable URL (a slug often holds the name), only this
 * one-way hash, which is enough for dedupe to block the same article coming back.
 */
export const REDACTED_URL_PREFIX = "redacted:";
export function redactedUrl(raw: string): string {
  return raw.startsWith(REDACTED_URL_PREFIX) ? raw : `${REDACTED_URL_PREFIX}${urlHash(raw)}`;
}
const storedUrlHash = (u: string) => (u.startsWith(REDACTED_URL_PREFIX) ? u.slice(REDACTED_URL_PREFIX.length) : urlHash(u));

/** Title without a trailing " - Publisher" part, lowercased, letters and digits only. */
export function normalizeTitle(title: string): string {
  return title
    .replace(/\s+[-|–—]\s+[^-|–—]{2,60}$/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function titleDateKey(title: string, publishedAt: string): string {
  return `${normalizeTitle(title)}|${publishedAt.slice(0, 10)}`;
}

export interface DedupeResult {
  kept: CollectedItem[];
  alreadySeen: number;
  duplicates: { title: string; publisher: string; url: string; duplicate_of: string }[];
}

/**
 * Drops items whose normalized URL is already stored or already in this run, and syndicated
 * copies (same title and date as an item kept in this run or already stored). Keeps the first.
 */
export function dedupe(
  items: CollectedItem[],
  stored: { url: string; title: string; published_at: string }[],
): DedupeResult {
  const seenUrls = new Set(stored.map((s) => storedUrlHash(s.url)));
  const seenTitles = new Map(stored.map((s) => [titleDateKey(s.title, s.published_at), s.url] as const));
  const kept: CollectedItem[] = [];
  const duplicates: DedupeResult["duplicates"] = [];
  let alreadySeen = 0;
  const runUrls = new Set<string>();

  for (const item of items) {
    const h = urlHash(item.url);
    if (seenUrls.has(h)) {
      alreadySeen++;
      continue;
    }
    if (runUrls.has(h)) continue; // same URL from two queries: not worth logging
    runUrls.add(h);
    const key = titleDateKey(item.title, item.published_at);
    const first = normalizeTitle(item.title) ? seenTitles.get(key) : undefined;
    if (first) {
      duplicates.push({ title: item.title, publisher: item.publisher, url: item.url, duplicate_of: first });
      continue;
    }
    seenTitles.set(key, item.url);
    kept.push(item);
  }
  return { kept, alreadySeen, duplicates };
}
