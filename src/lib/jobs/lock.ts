// Scheduled jobs write "job_started" / "job_finished" audit entries. They serve as a lock: Vercel cron
// can occasionally call the same run twice, and two digests or two pipeline runs at once must not happen.
// The audit log is append-only and read in insert order, so when two runs start together, both see
// both entries and the earlier one wins.
import type { AuditEntry } from "../types";

export const JOB_STARTED = "job_started";
export const JOB_FINISHED = "job_finished";

export type JobName = "collect" | "recheck" | "digest";

/** A run older than this without a "finished" entry is treated as dead (Vercel stops functions at 800 s). */
export const STALE_AFTER_MS = 15 * 60_000;

/** A second real run of the same job inside this gap is skipped (a duplicate cron call). */
export const MIN_GAP_MS: Record<JobName, number> = {
  collect: 6 * 3_600_000,
  recheck: 3 * 86_400_000,
  digest: 3 * 86_400_000,
};

const ageMs = (a: AuditEntry, now: number) => now - Date.parse(a.at);
const isJob = (a: AuditEntry, action: string, job: JobName) => a.action === action && a.detail?.job === job;

/** The token of the run that holds the job now (earliest unfinished, not stale), or null. */
export function lockHolder(auditLog: AuditEntry[], job: JobName, now: number): string | null {
  const finished = new Set(auditLog.filter((a) => isJob(a, JOB_FINISHED, job)).map((a) => a.detail?.token));
  const live = auditLog.find(
    (a) => isJob(a, JOB_STARTED, job) && !finished.has(a.detail?.token) && ageMs(a, now) >= -60_000 && ageMs(a, now) < STALE_AFTER_MS,
  );
  return (live?.detail?.token as string | undefined) ?? null;
}

/** When the job last finished a real (not dry) run successfully within its minimum gap, else null. */
export function recentRun(auditLog: AuditEntry[], job: JobName, now: number): string | null {
  const last = auditLog.findLast((a) => isJob(a, JOB_FINISHED, job) && a.detail?.ok === true && !a.detail?.dry);
  return last && ageMs(last, now) < MIN_GAP_MS[job] ? last.at : null;
}
