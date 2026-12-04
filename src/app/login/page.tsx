// Team sign-in: the shared passcode only (src/lib/auth.ts).
import type { Metadata } from "next";
import { Suspense } from "react";
import { safeNext } from "@/lib/auth";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in · Case Finder" };

async function FormWithNext({ searchParams }: { searchParams: PageProps<"/login">["searchParams"] }) {
  const sp = await searchParams;
  return <LoginForm next={safeNext(sp.next)} />;
}

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-stone-50 px-6">
      <div className="w-full max-w-sm rounded-xl bg-white p-8 ring-1 ring-stone-200">
        <h1 className="text-lg font-semibold text-stone-900">Case Finder</h1>
        <p className="mt-1 mb-6 text-sm text-stone-500">For the team only. Sign in with the team passcode.</p>
        <Suspense fallback={<div className="h-36" />}>
          <FormWithNext searchParams={searchParams} />
        </Suspense>
      </div>
    </main>
  );
}
