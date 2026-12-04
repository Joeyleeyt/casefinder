// Fetches an article page and extracts its text with Mozilla Readability (on linkedom).
// Respects robots.txt and spaces requests to one domain at least 1 s apart.
// The text is returned for this run only; callers must not store it.
import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import robotsParser from "robots-parser";
import { DomainLimiter, USER_AGENT, fetchWithTimeout, hostOf } from "./http";
import type { FetchFn } from "./types";

export type FetchOutcome =
  | { ok: true; text: string; finalUrl: string }
  | { ok: false; reason: string; finalUrl: string };

type Robots = ReturnType<typeof robotsParser>;

/** robots.txt per origin. An unreachable or 5xx robots.txt means "do not fetch" (conservative). */
export class RobotsCache {
  private cache = new Map<string, Promise<Robots | "allow" | "deny">>();
  constructor(
    private readonly fetchFn: FetchFn = fetch,
    private readonly limiter?: DomainLimiter,
  ) {}

  private async load(origin: string): Promise<Robots | "allow" | "deny"> {
    const url = `${origin}/robots.txt`;
    try {
      await this.limiter?.wait(url);
      const res = await fetchWithTimeout(this.fetchFn, url, { timeoutMs: 10_000 });
      if (res.status >= 500) return "deny";
      if (!res.ok) return "allow"; // 4xx: the site has no robots.txt
      return robotsParser(url, await res.text());
    } catch {
      return "deny";
    }
  }

  async allowed(url: string): Promise<boolean> {
    let origin: string;
    try {
      origin = new URL(url).origin;
    } catch {
      return false;
    }
    if (!this.cache.has(origin)) this.cache.set(origin, this.load(origin));
    const r = await this.cache.get(origin)!;
    if (r === "allow") return true;
    if (r === "deny") return false;
    return r.isAllowed(url, USER_AGENT) !== false;
  }
}

/** Readability's HTML → plain text with paragraph breaks kept, so quotes match across tags. */
export function htmlToText(html: string): string {
  const spaced = html.replace(/<\/?(p|div|h[1-6]|li|blockquote|tr|section|article|br|figcaption)\b[^>]*>/gi, "\n$&");
  const { document } = parseHTML(`<!doctype html><html><body>${spaced}</body></html>`);
  return (document.body?.textContent ?? "")
    .split("\n")
    .map((l: string) => l.replace(/[ \t ]+/g, " ").trim())
    .filter(Boolean)
    .join("\n\n");
}

export function extractArticleText(html: string): string | null {
  const { document } = parseHTML(html);
  // linkedom's document is close enough to the DOM for Readability.
  const article = new Readability(document as unknown as Document, { charThreshold: 200 }).parse();
  if (!article) return null;
  const text = article.content ? htmlToText(article.content) : (article.textContent ?? "").trim();
  return text || null;
}

export class ArticleFetcher {
  readonly robots: RobotsCache;
  private readonly fetchFn: FetchFn;

  constructor(
    private readonly opts: { fetchFn?: FetchFn; limiter?: DomainLimiter; timeoutMs?: number; minChars?: number } = {},
  ) {
    this.fetchFn = opts.fetchFn ?? fetch;
    this.robots = new RobotsCache(this.fetchFn, opts.limiter);
  }

  /** news.google.com links: follow redirects; null if the final URL is still on news.google.com. */
  private async resolveGoogleNews(url: string): Promise<string | null> {
    try {
      await this.opts.limiter?.wait(url);
      const res = await fetchWithTimeout(this.fetchFn, url, { timeoutMs: 15_000, redirect: "follow" });
      await res.body?.cancel();
      return !res.url || hostOf(res.url) === "news.google.com" ? null : res.url;
    } catch {
      return null;
    }
  }

  async fetch(url: string): Promise<FetchOutcome> {
    let target = url;
    if (hostOf(url) === "news.google.com") {
      const real = await this.resolveGoogleNews(url);
      if (!real) return { ok: false, reason: "google_news_redirect", finalUrl: url };
      target = real;
    }
    if (!(await this.robots.allowed(target))) return { ok: false, reason: "robots_txt", finalUrl: target };

    let res: Response;
    try {
      await this.opts.limiter?.wait(target);
      res = await fetchWithTimeout(this.fetchFn, target, {
        timeoutMs: this.opts.timeoutMs ?? 15_000,
        redirect: "follow",
        headers: { Accept: "text/html,application/xhtml+xml" },
      });
    } catch (e) {
      const timeout = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
      return { ok: false, reason: timeout ? "timeout" : "network_error", finalUrl: target };
    }
    const finalUrl = res.url || target;
    if (!res.ok) {
      await res.body?.cancel();
      const reason =
        res.status === 401 || res.status === 403
          ? `blocked_${res.status}`
          : res.status === 402
            ? "paywall_402"
            : `http_${res.status}`;
      return { ok: false, reason, finalUrl };
    }
    const type = res.headers.get("content-type") ?? "";
    if (type && !/html|xml/i.test(type)) {
      await res.body?.cancel();
      return { ok: false, reason: "not_html", finalUrl };
    }
    let text: string | null;
    try {
      text = extractArticleText(await res.text());
    } catch {
      return { ok: false, reason: "parse_error", finalUrl };
    }
    if (!text) return { ok: false, reason: "no_article_text", finalUrl };
    if (text.length < (this.opts.minChars ?? 400)) return { ok: false, reason: "too_short_or_paywall", finalUrl };
    return { ok: true, text, finalUrl };
  }
}
