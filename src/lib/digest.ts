// Weekly Telegram digest (spec section 12): the cases that reached Ready with a score at or above the
// digest threshold (config/scoring.json) since the last digest. Each case: score, suspect, city and state,
// then the hook sentence and a link to the case.
//
// Lists are worked out from the config on every read, so "reached Ready" is not stored anywhere.
// Instead each sent digest writes a "digest_sent" audit entry with the case IDs it listed, and the
// next digest lists Ready cases not sent before. A case merged into another counts as sent for both.
import { mergedInto } from "./data";
import { isAccused } from "./labels";
import { escapeHtml } from "./notify/telegram";
import type { AuditEntry, EvaluatedCase } from "./types";

export const DIGEST_ACTION = "digest_sent";

/** IDs already listed in a sent digest, plus the cases they were later merged into. */
export function announcedIds(auditLog: AuditEntry[]): Set<string> {
  const ids = new Set<string>();
  for (const a of auditLog) {
    if (a.action !== DIGEST_ACTION) continue;
    for (const id of [a.detail?.case_ids].flat()) {
      if (typeof id !== "string") continue;
      ids.add(id);
      const into = mergedInto(auditLog, id);
      if (into) ids.add(into);
    }
  }
  return ids;
}

/** When the last digest was sent, or null if none was. */
export function lastDigestAt(auditLog: AuditEntry[]): string | null {
  return auditLog.findLast((a) => a.action === DIGEST_ACTION)?.at ?? null;
}

/** Ready cases at or above `minScore` that no earlier digest listed, highest score first. */
export function digestCases(cases: EvaluatedCase[], auditLog: AuditEntry[], minScore: number): EvaluatedCase[] {
  const sent = announcedIds(auditLog);
  return cases
    .filter((c) => c.list === "ready" && c.score >= minScore && !sent.has(c.record.id))
    .sort((a, b) => b.score - a.score || a.record.id.localeCompare(b.record.id));
}

// Amsterdam, like the schedules (the server itself runs on UTC).
const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Amsterdam" });

/** The digest as Telegram HTML. */
export function digestHtml(cases: EvaluatedCase[], opts: { appUrl: string; minScore: number; since: string | null }): string {
  const base = opts.appUrl.replace(/\/+$/, "");
  const window = opts.since ? `since ${shortDate(opts.since)}` : "first digest";
  if (cases.length === 0) {
    return `<b>Case Finder</b>: no new Ready cases scoring ${opts.minScore}+ (${window}).\n<a href="${escapeHtml(`${base}/ready`)}">Open Ready</a>`;
  }
  const head = `<b>Case Finder</b>: ${cases.length} new Ready case${cases.length === 1 ? "" : "s"} scoring ${opts.minScore}+ (${window})`;
  // Each case: "1. 55 · Name · City, ST" (Accused before the name if not convicted, spec 16), then the hook
  // and the link on the next line, with a blank line between cases.
  const blocks = cases.map((c, i) => {
    const name = c.primary_suspect?.name?.trim() || "Unnamed suspect";
    const who = isAccused(c.facts.status) ? `Accused: ${name}` : name;
    const place = [c.facts.city, c.facts.state ?? "state?"].filter(Boolean).join(", ");
    const url = `${base}/cases/${encodeURIComponent(c.record.id)}`;
    return `${i + 1}. <b>${c.score}</b> · <b>${escapeHtml(who)}</b> · ${escapeHtml(place)}\n${escapeHtml(c.hook)} <a href="${escapeHtml(url)}">Open</a>`;
  });
  return [head, ...blocks].join("\n\n");
}
