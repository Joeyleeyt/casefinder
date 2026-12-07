// Scheduled jobs write "job_started" / "job_finished" audit entries. They serve as a lock: Vercel cron
// can occasionally call the same run twice, and two digests or two pipeline runs at once must not happen.
// The audit log is append-only and read in insert order, so when two runs start together, both see
// both entries and the earlier one wins.
import { aiConfig } from "../config";
import type { AuditEntry } from "../types";

export const JOB_STARTED = "job_started";
export const JOB_FINISHED = "job_finished";

export type JobName = "collect" | "recheck" | "digest";

/** Schedules are set in this time zone. Vercel cron only knows UTC, so vercel.json lists each job twice. */
export const SCHEDULE_TIME_ZONE = "Europe/Amsterdam";

/** A run older than this without a "finished" entry is treated as dead (Vercel stops functions at 800 s). */
export const STALE_AFTER_MS = 15 * 60_000;

/**
 * A second real run of the same job inside this gap is skipped (config/ai.json cron_min_gap_hours). It
 * absorbs duplicate cron calls and sets how often the Monday jobs run (every other Monday at 240 hours).
 */
export function minGapMs(job: JobName): number {
  return aiConfig.cron_min_gap_hours[job] * 3_600_000;
}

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
export function recentRun(auditLog: AuditEntry[], job: JobName, now: number, gapMs = minGapMs(job)): string | null {
  const last = auditLog.findLast((a) => isJob(a, JOB_FINISHED, job) && a.detail?.ok === true && !a.detail?.dry);
  return last && ageMs(last, now) < gapMs ? last.at : null;
}

/**
 * The next day (YYYY-MM-DD, in the schedule's time zone) a Monday job will really run: the first Monday,
 * from today on, at least the job's gap (rounded up to whole days) after the day it last ran. Used for the
 * Watchlist's "Next re-check" column. `lastRun` null = never ran, so the coming Monday.
 */
export function nextMondayRun(lastRun: string | null, now: Date, gapMs: number, timeZone: string): string {
  const day = (d: Date) => d.toLocaleDateString("en-CA", { timeZone }); // YYYY-MM-DD
  const dayNumber = (ymd: string) => Date.parse(`${ymd}T00:00:00Z`) / 86_400_000;
  const gapDays = Math.ceil(gapMs / 86_400_000);
  const lastDay = lastRun ? dayNumber(day(new Date(lastRun))) : -Infinity;
  for (let i = 0; i < 7 * 8; i++) {
    const ymd = day(new Date(now.getTime() + i * 86_400_000));
    const isMonday = new Date(`${ymd}T12:00:00Z`).getUTCDay() === 1;
    if (isMonday && dayNumber(ymd) - lastDay >= gapDays) return ymd;
  }
  return day(now);
}
