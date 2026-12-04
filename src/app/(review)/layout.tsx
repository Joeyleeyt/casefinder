import Link from "next/link";
import { Suspense } from "react";
import { DemoMenu } from "@/components/demo-menu";
import { NavTabs } from "@/components/nav-tabs";
import { countByList, currentMode, loadAll } from "@/lib/data";
import { currentSession } from "@/lib/session";
import { signOut } from "../login/actions";

async function DemoBanner() {
  if ((await currentMode()) !== "demo") return null;
  return (
    <div className="bg-amber-100 px-6 py-1.5 text-center text-xs text-amber-900">
      Demo mode: every case here is invented mock data. Nothing is collected from the web.
    </div>
  );
}

async function DemoControls() {
  if ((await currentMode()) !== "demo") return null;
  return <DemoMenu />;
}

async function SignedIn() {
  const session = await currentSession();
  if (!session) return null;
  return (
    <form action={signOut} className="flex items-center gap-3 text-sm">
      <span className="text-stone-500">{session.name}</span>
      <button type="submit" className="text-stone-600 hover:text-stone-900 hover:underline">
        Sign out
      </button>
    </form>
  );
}

async function NavWithCounts() {
  const { cases } = await loadAll();
  return <NavTabs counts={countByList(cases)} />;
}

export default function ReviewLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="min-h-screen bg-stone-50">
      <Suspense fallback={null}>
        <DemoBanner />
      </Suspense>
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex h-14 max-w-6xl items-stretch gap-8 px-6">
          <Link href="/ready" className="flex items-center font-semibold text-stone-900">
            Case Finder
          </Link>
          <Suspense
            fallback={
              <nav className="flex items-center gap-6 px-3 text-[15px] text-stone-400" aria-label="Lists">
                <span>Ready</span>
                <span>Watchlist</span>
                <span>Archive</span>
              </nav>
            }
          >
            <NavWithCounts />
          </Suspense>
          <div className="ml-auto flex items-center gap-4">
            <Suspense fallback={null}>
              <DemoControls />
            </Suspense>
            <Suspense fallback={null}>
              <SignedIn />
            </Suspense>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-6 py-8">{children}</main>
      <footer className="mx-auto max-w-6xl px-6 pb-8 text-xs text-stone-400">
        <Link href="/pipeline" className="hover:text-stone-700">
          Pipeline log
        </Link>
      </footer>
    </div>
  );
}
