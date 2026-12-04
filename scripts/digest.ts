// Phase 2: the weekly Telegram digest (spec section 12). Prints the message unless --send.
// The same digest is sent on a schedule through /api/cron/digest (src/lib/jobs/digest.ts).
//
// Usage:  npm run digest                 show the digest that would be sent (nothing is sent or saved)
//         npm run digest -- --send       send it to TELEGRAM_CHAT_ID and remember which cases were listed
//         npm run digest -- --find-chat  list the chats the bot has seen, to find TELEGRAM_CHAT_ID
//
// Needs TELEGRAM_BOT_TOKEN (from @BotFather) and TELEGRAM_CHAT_ID in .env for --send.
// Case links use APP_URL (defaults to http://localhost:3000, which only works on this computer).
import { parseArgs } from "node:util";
import { prepareDigest, sendDigest, telegramSettings } from "../src/lib/jobs/digest";
import { recentChats } from "../src/lib/notify/telegram";
import { storeBackend } from "../src/lib/store";

const { values } = parseArgs({
  options: { send: { type: "boolean", default: false }, "find-chat": { type: "boolean", default: false } },
});

const plain = (html: string) =>
  html.replace(/<a href="[^"]*">([^<]*)<\/a>/g, "[$1]").replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

async function main() {
  const { token } = telegramSettings();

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

  const d = await prepareDigest();
  console.log(`Store: ${storeBackend("live")}. Links point to ${d.appUrl}${process.env.APP_URL ? "" : " (APP_URL not set)"}.`);
  console.log(`${d.cases.length} case(s) to list, ${d.parts} Telegram message(s).\n`);
  console.log(plain(d.html));
  console.log("");

  if (!values.send) {
    console.log("Nothing sent. Re-run with --send to post it to the team chat.");
    return;
  }
  const sent = await sendDigest(d);
  console.log(`Sent ${sent} message(s) to the team chat.`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
