// Telegram Bot API: send a message to the team chat. The bot token is part of the request URL,
// so errors here never include the URL or the token.

export const TELEGRAM_MAX_CHARS = 4096;

export class TelegramError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "TelegramError";
  }
}

/** Escapes text for Telegram's HTML parse mode. */
export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Packs pieces joined by `sep` into parts of at most `max` characters. */
function pack(pieces: string[], sep: string, max: number): string[] {
  const parts: string[] = [];
  let current = "";
  for (const piece of pieces) {
    const next = current ? `${current}${sep}${piece}` : piece;
    if (current && next.length > max) {
      parts.push(current);
      current = piece;
    } else {
      current = next;
    }
  }
  if (current.trim()) parts.push(current);
  return parts;
}

/**
 * Splits a message so each part fits Telegram's limit: between paragraphs (blank lines) where possible,
 * so one case's lines stay together; an over-long paragraph is split at line breaks, an over-long line cut.
 */
export function splitMessage(text: string, max = TELEGRAM_MAX_CHARS): string[] {
  const cut = (line: string) => (line.length > max ? line.slice(0, max - 1) + "…" : line);
  const paragraphs = text.split("\n\n").flatMap((p) => (p.length > max ? pack(p.split("\n").map(cut), "\n", max) : [p]));
  return pack(paragraphs, "\n\n", max);
}

interface TelegramResponse<T> {
  ok: boolean;
  result?: T;
  description?: string;
  parameters?: { retry_after?: number };
}

async function call<T>(token: string, method: string, body: unknown, fetchFn: typeof fetch): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetchFn(`https://api.telegram.org/bot${token}/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      });
    } catch (e) {
      throw new TelegramError(`Telegram ${method}: network error (${e instanceof Error ? e.name : "unknown"})`, 0);
    }
    const data = (await res.json().catch(() => ({ ok: false }))) as TelegramResponse<T>;
    if (data.ok && data.result !== undefined) return data.result;
    const wait = data.parameters?.retry_after;
    if (res.status === 429 && wait && attempt < 2) {
      await new Promise((r) => setTimeout(r, Math.min(wait, 30) * 1000));
      continue;
    }
    const hint =
      res.status === 401 ? " (the bot token is wrong)" :
      res.status === 400 && /chat not found/i.test(data.description ?? "") ? " (wrong chat ID, or the bot is not in that chat)" :
      res.status === 403 ? " (the bot was removed from the chat or cannot post there)" : "";
    throw new TelegramError(`Telegram ${method} failed: ${res.status} ${data.description ?? ""}${hint}`.trim(), res.status);
  }
}

/** Sends `html` (Telegram HTML mode) to one chat, split into parts if long. Returns the number of messages sent. */
export async function sendTelegram(opts: { token: string; chatId: string; html: string; fetchFn?: typeof fetch }): Promise<number> {
  const fetchFn = opts.fetchFn ?? fetch;
  const parts = splitMessage(opts.html);
  for (const text of parts) {
    await call(opts.token, "sendMessage", {
      chat_id: opts.chatId,
      text,
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
    }, fetchFn);
  }
  return parts.length;
}

export interface TelegramChat {
  id: number;
  type: string;
  title?: string;
  username?: string;
}

/** Chats the bot has seen messages from recently (to find the team chat's ID). */
export async function recentChats(token: string, fetchFn: typeof fetch = fetch): Promise<TelegramChat[]> {
  const updates = await call<{ message?: { chat: TelegramChat }; my_chat_member?: { chat: TelegramChat }; channel_post?: { chat: TelegramChat } }[]>(
    token, "getUpdates", { allowed_updates: ["message", "my_chat_member", "channel_post"] }, fetchFn,
  );
  const byId = new Map<number, TelegramChat>();
  for (const u of updates) {
    const chat = u.message?.chat ?? u.my_chat_member?.chat ?? u.channel_post?.chat;
    if (chat) byId.set(chat.id, chat);
  }
  return [...byId.values()];
}
