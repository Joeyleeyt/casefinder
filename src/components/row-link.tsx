"use client";
import { useRouter } from "next/navigation";

/** Makes a whole table row open the case page. The hook text inside is also a real link. */
export function RowLink({ href, children }: { href: string; children: React.ReactNode }) {
  const router = useRouter();
  return (
    <tr
      onClick={(e) => {
        if ((e.target as HTMLElement).closest("a,button")) return;
        router.push(href);
      }}
      className="cursor-pointer border-t border-stone-100 align-top transition-colors hover:bg-stone-50"
    >
      {children}
    </tr>
  );
}
