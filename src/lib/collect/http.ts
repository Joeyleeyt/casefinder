// Shared HTTP helpers: one user agent, timeouts, and at most 1 request per second per domain.
import type { FetchFn } from "./types";

export const USER_AGENT = "CaseFinder/0.1 (internal research tool)";

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Spaces requests to the same domain at least `gapMs` apart (default 1 s). */
export class DomainLimiter {
  private next = new Map<string, number>();
  constructor(private readonly gapMs = 1000) {}

  async wait(url: string): Promise<void> {
    const host = hostOf(url);
    const now = Date.now();
    const at = Math.max(now, this.next.get(host) ?? 0);
    this.next.set(host, at + this.gapMs); // reserve the slot before waiting
    if (at > now) await sleep(at - now);
  }
}

export async function fetchWithTimeout(
  fetchFn: FetchFn,
  url: string,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<Response> {
  const { timeoutMs = 15_000, headers, ...rest } = init;
  return fetchFn(url, {
    ...rest,
    headers: { "User-Agent": USER_AGENT, ...(headers as Record<string, string> | undefined) },
    signal: AbortSignal.timeout(timeoutMs),
  });
}

/** Runs `fn` over `items` with at most `limit` running at once, keeping order. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return out;
}
