// Date parsing for collector responses. Everything becomes an ISO timestamp.

const UNIT_MS: Record<string, number> = {
  sec: 1000, second: 1000, min: 60_000, minute: 60_000, hour: 3_600_000, day: 86_400_000,
  week: 7 * 86_400_000, month: 30 * 86_400_000, year: 365 * 86_400_000,
};

/** Serper gives "8 hours ago", "1 day ago", "2 weeks ago" or "Dec 1, 2026". */
export function parseSerperDate(s: string | undefined, now = new Date()): string {
  if (!s) return now.toISOString();
  const rel = s.trim().toLowerCase().match(/^(\d+)\s*(sec|second|min|minute|hour|day|week|month|year)s?\s+ago$/);
  if (rel) return new Date(now.getTime() - Number(rel[1]) * UNIT_MS[rel[2]]).toISOString();
  const abs = Date.parse(s);
  return Number.isNaN(abs) ? now.toISOString() : new Date(abs).toISOString();
}

/** RSS pubDate (RFC 822) or Atom ISO date. */
export function parseFeedDate(s: string | undefined, now = new Date()): string {
  const t = s ? Date.parse(s) : NaN;
  return Number.isNaN(t) ? now.toISOString() : new Date(t).toISOString();
}
