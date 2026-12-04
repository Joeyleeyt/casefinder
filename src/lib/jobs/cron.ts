// Shared by the /api/cron/* routes: the CRON_SECRET check, the job lock, the failure alert and the reply.
// Vercel calls each route on its schedule (vercel.json) with "Authorization: Bearer <CRON_SECRET>".
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { escapeHtml, sendTelegram } from "../notify/telegram";
import { mutateStore, readStore } from "../store";
import { JOB_FINISHED, JOB_STARTED, lockHolder, recentRun, type JobName } from "./lock";

/** CRON_SECRET must be set and at least this long, or every call is refused. */
export const MIN_SECRET_LENGTH = 16;

const digestOf = (s: string) => createHash("sha256").update(s).digest();

/** True when the Authorization header carries the configured CRON_SECRET (constant-time compare). */
export function cronAuthorized(header: string | null, secret: string | undefined = process.env.CRON_SECRET): boolean {
  const s = secret?.trim() ?? "";
  if (s.length < MIN_SECRET_LENGTH || !header) return false;
  return timingSafeEqual(digestOf(header), digestOf(`Bearer ${s}`));
}

export interface JobOutcome {
  ok: boolean;
  summary: string;
}

export interface JobReply extends JobOutcome {
  job: JobName;
  skipped?: string;
  dry: boolean;
  seconds: number;
  log: string[];
}

const LABEL: Record<JobName, string> = {
  collect: "daily collection",
  recheck: "weekly re-check",
  digest: "weekly digest",
};

/** Posts a short failure notice to the team chat, if Telegram is set up. Never throws. */
export async function alertTeam(text: string): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
  if (!token || !chatId) return;
  try {
    await sendTelegram({ token, chatId, html: `⚠️ <b>Case Finder</b>: ${escapeHtml(text)}` });
  } catch (e) {
    console.error(`Could not send the failure alert: ${e instanceof Error ? e.message : e}`);
  }
}

/**
 * Runs one job under the lock and records how it went. A job that another run holds, or that already
 * ran inside its minimum gap (a duplicate cron call), is skipped. Dry runs skip the gap check and are
 * not counted as runs.
 */
export async function runJob(
  job: JobName,
  opts: { dry: boolean },
  fn: (log: (line: string) => void) => Promise<JobOutcome>,
): Promise<JobReply> {
  const started = Date.now();
  const lines: string[] = [];
  const log = (line: string) => void lines.push(line);
  const reply = (r: Omit<JobReply, "job" | "dry" | "seconds" | "log">): JobReply => ({
    job, dry: opts.dry, seconds: Math.round((Date.now() - started) / 1000), log: lines, ...r,
  });
  const token = randomUUID();

  const blocked = await mutateStore((store) => {
    const now = Date.now();
    if (lockHolder(store.audit_log, job, now)) return "another run of this job is still in progress";
    const last = opts.dry ? null : recentRun(store.audit_log, job, now);
    if (last) return `it already ran at ${last}`;
    store.audit_log.push({ at: new Date(now).toISOString(), actor: "system", action: JOB_STARTED, detail: { job, token, dry: opts.dry } });
    return null;
  }, "live");
  if (blocked) return reply({ ok: true, summary: `Skipped: ${blocked}.`, skipped: blocked });

  // Two calls at the same moment both wrote a start entry; the earlier one in the log goes ahead.
  const holder = lockHolder((await readStore("live", ["audit_log"])).audit_log, job, Date.now());
  if (holder !== token) {
    await finish({ ok: true, summary: "Skipped: a duplicate call started at the same time." }, true);
    return reply({ ok: true, summary: "Skipped: a duplicate call started at the same time.", skipped: "duplicate call" });
  }

  let outcome: JobOutcome;
  try {
    outcome = await fn(log);
  } catch (e) {
    outcome = { ok: false, summary: e instanceof Error ? e.message : String(e) };
    log(`Failed: ${outcome.summary}`);
  }
  await finish(outcome, false).catch((e) => log(`Could not record the end of the run: ${e instanceof Error ? e.message : e}`));
  if (!outcome.ok && !opts.dry) await alertTeam(`the ${LABEL[job]} failed. ${outcome.summary}`);
  return reply(outcome);

  function finish(o: JobOutcome, skipped: boolean) {
    return mutateStore((store) => {
      store.audit_log.push({
        at: new Date().toISOString(),
        actor: "system",
        action: JOB_FINISHED,
        detail: { job, token, ok: o.ok && !skipped, dry: opts.dry, skipped, summary: o.summary, seconds: Math.round((Date.now() - started) / 1000) },
      });
    }, "live");
  }
}

/** Schedules are set in this time zone. Vercel cron only knows UTC, so vercel.json lists each job twice. */
export const SCHEDULE_TIME_ZONE = "Europe/Amsterdam";

/** The hour (0–23) on the clock in the schedule time zone. */
export function scheduleHour(now: Date, timeZone = SCHEDULE_TIME_ZONE): number {
  const h = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hourCycle: "h23" }).format(now);
  return Number(h);
}

/**
 * Reads the cron request: refuses it without the secret (401). `?hour=6` (from vercel.json) means "only at
 * 06:xx Amsterdam time": the call in the other UTC slot answers 200 and does nothing. Vercel lists each job at
 * both UTC hours (winter UTC+1, summer UTC+2), so exactly one of them runs. `?dry=1` and `?limit=n` are for test calls.
 */
export function cronRequest(request: Request, now = new Date()): { ok: false; response: Response } | { ok: true; dry: boolean; limit: number | null } {
  if (!cronAuthorized(request.headers.get("authorization"))) {
    return { ok: false, response: Response.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  const url = new URL(request.url);
  const wanted = url.searchParams.get("hour");
  if (wanted !== null && Number(wanted) !== scheduleHour(now)) {
    const skipped = `not ${wanted.padStart(2, "0")}:00 in ${SCHEDULE_TIME_ZONE} now (the other daylight-saving slot runs it)`;
    return { ok: false, response: Response.json({ ok: true, skipped, summary: `Skipped: ${skipped}.` }) };
  }
  const dry = url.searchParams.get("dry") === "1";
  const n = Number(url.searchParams.get("limit"));
  return { ok: true, dry, limit: Number.isInteger(n) && n > 0 ? n : null };
}

/** The JSON reply; only the summary goes to the server log (the full log can hold article titles). */
export function cronResponse(r: JobReply): Response {
  console.log(`[cron ${r.job}] ${r.ok ? "ok" : "FAILED"}${r.dry ? " (dry run)" : ""} in ${r.seconds}s: ${r.summary}`);
  return Response.json(r, { status: r.ok ? 200 : 500 });
}
