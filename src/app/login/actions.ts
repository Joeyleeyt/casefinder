"use server";
// Sign in with the team passcode, and sign out. See src/lib/auth.ts.
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { configuredPasscode, createSessionValue, passcodeMatches, safeNext, SESSION_COOKIE, SESSION_DAYS, TEAM_ACTOR } from "@/lib/auth";

export type SignInState = { error: string | null };

export async function signIn(_prev: SignInState, form: FormData): Promise<SignInState> {
  const typed = String(form.get("passcode") ?? "");
  const passcode = configuredPasscode();
  if (!passcode) return { error: "No passcode is set up yet. Whoever runs Case Finder needs to set APP_PASSCODE." };
  if (!(await passcodeMatches(typed, passcode))) {
    await new Promise((r) => setTimeout(r, 1000)); // slows down guessing
    return { error: "That passcode is not right." };
  }
  // No name is asked for: changes are logged as the team (TEAM_ACTOR), not per person.
  (await cookies()).set(SESSION_COOKIE, await createSessionValue(TEAM_ACTOR, passcode), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_DAYS * 86_400,
  });
  redirect(safeNext(form.get("next")));
}

export async function signOut(): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login");
}
