// Serper.dev Google News search: the main news source.
// POST https://google.serper.dev/news with X-API-KEY. Response (checked against a real reply on
// 2026-12-02): { searchParameters, news: [{ title, link, snippet?, date, source, imageUrl }], credits }.
// `date` is relative ("8 hours ago") or absolute ("Dec 1, 2026"). One call costs 1 credit (10 results).
import { parseSerperDate } from "./dates";
import { fetchWithTimeout } from "./http";
import type { CollectedItem, FetchFn } from "./types";

export const SERPER_NEWS_URL = "https://google.serper.dev/news";
/** Web search: same request and cost, results under `organic`. Reaches older stories the news index drops. */
export const SERPER_SEARCH_URL = "https://google.serper.dev/search";
/** Results per Serper page at the default `num`; a shorter page means there is no next page. */
export const SERPER_PAGE_SIZE = 10;

export class SerperError extends Error {
  override name = "SerperError";
  constructor(
    /** HTTP status, or null for a network error / timeout. */
    readonly status: number | null,
    message: string,
  ) {
    super(message);
  }
}

/** Auth or credit errors, rate limits, server errors and network errors switch the run to RSS. */
export function shouldFallBack(e: SerperError): boolean {
  return e.status === null || [401, 402, 403, 429].includes(e.status) || e.status >= 500;
}

interface SerperNewsResult {
  title?: string;
  link?: string;
  snippet?: string;
  date?: string;
  source?: string;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "Unknown";
  }
}

export async function serperNews(
  query: string,
  opts: {
    apiKey: string;
    fetchFn?: FetchFn;
    state?: string | null;
    now?: Date;
    /** Time filter; "qdr:d" = past day (default), "qdr:w" week, "qdr:m" month, null = any time. */
    tbs?: string | null;
    /** Result page (Serper's documented `page` parameter, default 1). Each page is one call. */
    page?: number;
    /** "news" (default) or "search" (web results; used by calibration for older cases). */
    endpoint?: "news" | "search";
  },
): Promise<CollectedItem[]> {
  const fetchFn = opts.fetchFn ?? fetch;
  const web = opts.endpoint === "search";
  let res: Response;
  try {
    res = await fetchWithTimeout(fetchFn, web ? SERPER_SEARCH_URL : SERPER_NEWS_URL, {
      method: "POST",
      headers: { "X-API-KEY": opts.apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        q: query,
        gl: "us",
        hl: "en",
        ...(opts.tbs === null ? {} : { tbs: opts.tbs ?? "qdr:d" }),
        ...(opts.page && opts.page > 1 ? { page: opts.page } : {}),
      }),
      timeoutMs: 20_000,
    });
  } catch (e) {
    throw new SerperError(null, e instanceof Error ? e.message : String(e));
  }
  if (!res.ok) {
    // Serper error bodies are short JSON ({"message": "..."}); they never contain the key.
    const body = (await res.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 200);
    throw new SerperError(res.status, `HTTP ${res.status}${body ? `: ${body}` : ""}`);
  }
  let data: { news?: SerperNewsResult[]; organic?: SerperNewsResult[] };
  try {
    data = (await res.json()) as { news?: SerperNewsResult[]; organic?: SerperNewsResult[] };
  } catch {
    throw new SerperError(res.status, "Response was not JSON");
  }
  const now = opts.now ?? new Date();
  return ((web ? data.organic : data.news) ?? [])
    .filter((n): n is SerperNewsResult & { title: string; link: string } => !!n.title && !!n.link)
    .map((n) => ({
      url: n.link,
      title: n.title.trim(),
      publisher: n.source?.trim() || hostOf(n.link),
      published_at: parseSerperDate(n.date, now),
      source_type: "news" as const,
      state: opts.state ?? null,
      snippet: n.snippet?.trim() || undefined,
      collector: "serper" as const,
    }));
}
