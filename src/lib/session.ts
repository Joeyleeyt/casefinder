// Server-side session helpers (Server Components, Server Functions, Route Handlers).
import { cookies } from "next/headers";
import { connection } from "next/server";
import { configuredPasscode, readSessionValue, SESSION_COOKIE, type Session } from "./auth";

/** The signed-in team member, or null. Always read at request time (it checks the clock for expiry). */
export async function currentSession(): Promise<Session | null> {
  await connection();
  const value = (await cookies()).get(SESSION_COOKIE)?.value;
  return readSessionValue(value, configuredPasscode(), Date.now());
}
