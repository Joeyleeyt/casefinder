// Builds and sends the Telegram digest (every other Monday). Used by `npm run digest` and /api/cron/digest.
import { scoringConfig } from "../config";
import { DIGEST_ACTION, digestCases, digestHtml, lastDigestAt } from "../digest";
import { sendTelegram, splitMessage } from "../notify/telegram";
import { evaluateCase } from "../pipeline/evaluate";
import { mutateStore, readStore } from "../store";
import type { EvaluatedCase } from "../types";

export interface PreparedDigest {
  cases: EvaluatedCase[];
  html: string;
  /** Telegram messages it takes (4,096 characters each). */
  parts: number;
  since: string | null;
  minScore: number;
  appUrl: string;
}

export function appUrl(): string {
  return process.env.APP_URL?.trim() || "http://localhost:3000";
}

export async function prepareDigest(now = new Date()): Promise<PreparedDigest> {
  const minScore = scoringConfig.thresholds.digest;
  const store = await readStore("live", ["cases", "audit_log"]);
  const cases = digestCases(store.cases.map((r) => evaluateCase(r, now)), store.audit_log, minScore);
  const since = lastDigestAt(store.audit_log);
  const url = appUrl();
  const html = digestHtml(cases, { appUrl: url, minScore, since });
  return { cases, html, parts: splitMessage(html).length, since, minScore, appUrl: url };
}

/** Telegram settings from the environment; names what is missing. */
export function telegramSettings(): { token: string; chatId: string; missing: string[] } {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim() ?? "";
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim() ?? "";
  return { token, chatId, missing: [!token && "TELEGRAM_BOT_TOKEN", !chatId && "TELEGRAM_CHAT_ID"].filter((x): x is string => !!x) };
}

/**
 * Sends the digest, then records which cases it listed (so the next one skips them).
 * Throws if Telegram is not set up or the send fails; if only the record fails, the error says so.
 */
export async function sendDigest(d: PreparedDigest): Promise<number> {
  const { token, chatId, missing } = telegramSettings();
  if (missing.length) throw new Error(`Not sent: ${missing.join(" and ")} not set.`);
  const sent = await sendTelegram({ token, chatId, html: d.html });
  try {
    await mutateStore((s) => {
      s.audit_log.push({
        at: new Date().toISOString(),
        actor: "system",
        action: DIGEST_ACTION,
        detail: { case_ids: d.cases.map((c) => c.record.id), messages: sent, min_score: d.minScore, since: d.since },
      });
    }, "live");
  } catch (e) {
    throw new Error(`Sent, but could not save which cases were listed (${e instanceof Error ? e.message : e}). The next digest will list them again.`);
  }
  return sent;
}
