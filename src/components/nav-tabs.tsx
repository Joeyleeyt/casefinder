"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ListName } from "@/lib/types";

const TABS: { list: ListName; label: string }[] = [
  { list: "ready", label: "Ready" },
  { list: "watchlist", label: "Watchlist" },
  { list: "archive", label: "Archive" },
];

export function NavTabs({ counts }: { counts: Record<ListName, number> }) {
  const pathname = usePathname();
  return (
    <nav className="flex h-full items-stretch gap-1" aria-label="Lists">
      {TABS.map((t) => {
        const active = pathname.startsWith(`/${t.list}`);
        return (
          <Link
            key={t.list}
            href={`/${t.list}`}
            aria-current={active ? "page" : undefined}
            className={`flex items-center gap-2 border-b-2 px-3 text-[15px] transition-colors ${
              active
                ? "border-stone-900 font-semibold text-stone-900"
                : "border-transparent text-stone-500 hover:text-stone-900"
            }`}
          >
            {t.label}
            <span
              className={`rounded-full px-2 py-0.5 text-xs tabular-nums ${
                active ? "bg-stone-900 text-white" : "bg-stone-100 text-stone-600"
              }`}
            >
              {counts[t.list]}
            </span>
          </Link>
        );
      })}
    </nav>
  );
}
