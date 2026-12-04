"use client";
import { useActionState } from "react";
import { signIn, type SignInState } from "./actions";

const initial: SignInState = { error: null, name: "" };

export function LoginForm({ next }: { next: string }) {
  const [state, formAction, pending] = useActionState(signIn, initial);
  const input =
    "mt-1 block h-11 w-full rounded-lg bg-white px-3 text-[15px] text-stone-900 ring-1 ring-stone-300 focus:outline-none focus:ring-2 focus:ring-stone-900";

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="next" value={next} />
      <label className="block text-sm font-medium text-stone-700">
        Your name
        <input name="name" defaultValue={state.name} required maxLength={40} autoComplete="name" className={input} />
      </label>
      <label className="block text-sm font-medium text-stone-700">
        Team passcode
        <input name="passcode" type="password" required autoComplete="current-password" autoFocus={!!state.name} className={input} />
      </label>
      {state.error && (
        <p role="alert" className="rounded-lg bg-stone-100 px-3 py-2 text-sm text-stone-800 ring-1 ring-stone-200">
          {state.error}
        </p>
      )}
      <button
        type="submit"
        disabled={pending}
        className="inline-flex h-11 w-full items-center justify-center rounded-lg bg-stone-900 text-sm font-semibold text-white hover:bg-stone-800 disabled:opacity-60"
      >
        {pending ? "Checking…" : "Sign in"}
      </button>
    </form>
  );
}
