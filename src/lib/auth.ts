// Shared-passcode sign-in (a stand-in until Supabase Auth). The team signs in with one passcode
// (APP_PASSCODE) plus their name; the name goes into the audit log as the actor.
//
// The session cookie is "name|issued-at|signature", signed with HMAC-SHA256 keyed by the passcode,
// so changing the passcode signs everyone out. Uses Web Crypto only (works in Proxy and on the server).

export const SESSION_COOKIE = "cf_session";
export const SESSION_DAYS = 30;
/** Sign-in asks only for the passcode, so the audit log records changes as made by the team. */
export const TEAM_ACTOR = "Team";
const VERSION = "v1";
const enc = new TextEncoder();

export interface Session {
  name: string;
  issuedAt: number;
}

/** The configured passcode, or null if none is set (then nobody can sign in). */
export function configuredPasscode(env: Record<string, string | undefined> = process.env): string | null {
  const p = env.APP_PASSCODE?.trim();
  return p ? p : null;
}

async function hmacHex(key: string, message: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(message)));
  return Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
}

function sameString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Compares a typed passcode with the configured one without leaking timing. */
export async function passcodeMatches(input: string, passcode: string): Promise<boolean> {
  const [a, b] = await Promise.all([hmacHex(VERSION, input.trim()), hmacHex(VERSION, passcode)]);
  return sameString(a, b);
}

/** Cleans the name typed at sign-in: trimmed, single spaces, at most 40 characters. */
export function cleanName(raw: string): string {
  return raw.replace(/\s+/g, " ").trim().slice(0, 40);
}

export async function createSessionValue(name: string, passcode: string, now = Date.now()): Promise<string> {
  const n = encodeURIComponent(cleanName(name));
  const sig = await hmacHex(passcode, `${VERSION}|${n}|${now}`);
  return `${n}|${now}|${sig}`;
}

/** The session in a cookie value, or null if it is missing, tampered with, expired or signed with an old passcode. */
export async function readSessionValue(value: string | undefined, passcode: string | null, now = Date.now()): Promise<Session | null> {
  if (!value || !passcode) return null;
  const parts = value.split("|");
  if (parts.length !== 3) return null;
  const [n, iat, sig] = parts;
  const issuedAt = Number(iat);
  if (!Number.isFinite(issuedAt) || issuedAt > now + 60_000 || now - issuedAt > SESSION_DAYS * 86_400_000) return null;
  if (!sameString(sig, await hmacHex(passcode, `${VERSION}|${n}|${iat}`))) return null;
  try {
    const name = cleanName(decodeURIComponent(n));
    return name ? { name, issuedAt } : null;
  } catch {
    return null;
  }
}

/** Where to go after sign-in: only paths on this site (no "//host" or full URLs). */
export function safeNext(raw: unknown): string {
  const s = typeof raw === "string" ? raw : "";
  return s.startsWith("/") && !s.startsWith("//") && !s.startsWith("/\\") && !s.startsWith("/login") ? s : "/ready";
}
