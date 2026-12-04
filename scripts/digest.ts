// Phase 2: the weekly Telegram digest (spec section 12). Prints the message unless --send.
//
// Usage:  npm run digest                 show the digest that would be sent (nothing is sent or saved)
//         npm run digest -- --send       send it to TELEGRAM_CHAT_ID and remember which cases were listed
//         npm run digest -- --find-chat  list the chats the bot has seen, to find TELEGRAM_CHAT_ID
//
// Needs TELEGRAM_BOT_TOKEN (from @BotFather) and TELEGRAM_CHAT_ID in .env for --send.
// Case links use APP_URL (defaults to http://localhost:3000, which only works on this computer).
import { parseArgs } from "node:util";
import { scoringConfig } from "../src/lib/config";
import { DIGEST_ACTION, digestCases, digestHtml, lastDigestAt } from "../src/lib/digest";
import { recentChats, sendTelegram, splitMessage } from "../src/lib/notify/telegram";
import { evaluateCase } from "../src/lib/pipeline/evaluate";
import { mutateStore, readStore, storeBackend } from "../src/lib/store";

const { values } = parseArgs({
  options: { send: { type: "boolean", default: false }, "find-chat": { type: "boolean", default: false } },
});

const plain = (html: string) =>
  html.replace(/<a href="[^"]*">([^<]*)<\/a>/g, "[$1]").replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

async function main() {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim() ?? "";
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim() ?? "";

  if (values["find-chat"]) {
    if (!token) throw new Error("TELEGRAM_BOT_TOKEN is not set in .env.");
    const chats = await recentChats(token);
    if (chats.length === 0) {
      console.log("The bot has not seen any messages yet. Add it to the team group, send a message in the group, then run this again.");
      return;
    }
    console.log("Chats the bot has seen (put the team group's id in .env as TELEGRAM_CHAT_ID):");
    for (const c of chats) console.log(`  ${c.id}  ${c.type}  ${c.title ?? c.username ?? ""}`);
    return;
  }

  const appUrl = process.env.APP_URL || "http://localhost:3000";
  const minScore = scoringConfig.thresholds.digest;
  const store = await readStore("live");
  const now = new Date();
  const cases = digestCases(store.cases.map((r) => evaluateCase(r, now)), store.audit_log, minScore);
  const since = lastDigestAt(store.audit_log);
  const html = digestHtml(cases, { appUrl, minScore, since });
  const parts = splitMessage(html).length;

  console.log(`Store: ${storeBackend("live")}. Links point to ${appUrl}${process.env.APP_URL ? "" : " (APP_URL not set)"}.`);
  console.log(`${cases.length} case(s) to list, ${parts} Telegram message(s).\n`);
  console.log(plain(html));
  console.log("");

  if (!values.send) {
    console.log("Nothing sent. Re-run with --send to post it to the team chat.");
    return;
  }
  const missing = [!token && "TELEGRAM_BOT_TOKEN", !chatId && "TELEGRAM_CHAT_ID"].filter(Boolean);
  if (missing.length) throw new Error(`Not sent: ${missing.join(" and ")} missing in .env.`);

  const sent = await sendTelegram({ token, chatId, html });
  try {
    await mutateStore((s) => {
      s.audit_log.push({
        at: new Date().toISOString(),
        actor: "system",
        action: DIGEST_ACTION,
        detail: { case_ids: cases.map((c) => c.record.id), messages: sent, min_score: minScore, since },
      });
    }, "live");
  } catch (e) {
    console.error(`Sent, but could not save which cases were listed (${e instanceof Error ? e.message : e}). The next digest will list them again.`);
    process.exit(1);
  }
  console.log(`Sent ${sent} message(s) to the team chat.`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
