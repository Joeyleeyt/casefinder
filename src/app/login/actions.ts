"use server";
// Sign in with the team passcode, and sign out. See src/lib/auth.ts.
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cleanName, configuredPasscode, createSessionValue, passcodeMatches, safeNext, SESSION_COOKIE, SESSION_DAYS } from "@/lib/auth";

export type SignInState = { error: string | null; name: string };

export async function signIn(_prev: SignInState, form: FormData): Promise<SignInState> {
  const name = cleanName(String(form.get("name") ?? ""));
  const typed = String(form.get("passcode") ?? "");
  const passcode = configuredPasscode();
  if (!passcode) return { error: "No passcode is set up yet. Whoever runs Case Finder needs to set APP_PASSCODE.", name };
  if (!name) return { error: "Type your name. It shows in the change log next to what you approve or edit.", name };
  if (!(await passcodeMatches(typed, passcode))) {
    await new Promise((r) => setTimeout(r, 1000)); // slows down guessing
    return { error: "That passcode is not right.", name };
  }
  (await cookies()).set(SESSION_COOKIE, await createSessionValue(name, passcode), {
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
