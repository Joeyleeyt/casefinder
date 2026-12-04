"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { BUCKET_LABEL, STATUS_LABEL } from "@/lib/labels";
import type { ListName, Status } from "@/lib/types";

interface Props {
  list: ListName;
  current: Record<string, string>;
  states: string[];
  statuses: Status[];
  total: number;
}

const selectCls =
  "h-9 rounded-md bg-white px-2.5 text-sm text-stone-800 ring-1 ring-stone-300 focus:ring-2 focus:ring-stone-500 focus:outline-none";

export function FilterBar({ list, current, states, statuses, total }: Props) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [q, setQ] = useState(current.q ?? "");
  const first = useRef(true);

  const go = (patch: Record<string, string>) => {
    const next = { ...current, ...patch };
    delete next.page;
    const params = new URLSearchParams(Object.entries(next).filter(([, v]) => v));
    start(() => router.replace(`/${list}${params.size ? `?${params}` : ""}`));
  };

  // Search as you type, after a short pause.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const t = setTimeout(() => go({ q }), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const active = ["state", "status", "bucket", "q"].some((k) => current[k]);
  const exportParams = new URLSearchParams(
    Object.entries(current).filter(([k, v]) => v && k !== "page"),
  );

  return (
    <div className="flex flex-wrap items-center gap-2">
      <input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search suspect, victim or agency"
        aria-label="Search"
        className={`${selectCls} w-72 px-3`}
      />
      <select aria-label="State" value={current.state ?? ""} onChange={(e) => go({ state: e.target.value })} className={selectCls}>
        <option value="">All states</option>
        {states.map((s) => (
          <option key={s} value={s}>{s}</option>
        ))}
      </select>
      <select aria-label="Status" value={current.status ?? ""} onChange={(e) => go({ status: e.target.value })} className={selectCls}>
        <option value="">All statuses</option>
        {statuses.map((s) => (
          <option key={s} value={s}>{STATUS_LABEL[s]}</option>
        ))}
      </select>
      <select aria-label="Bucket" value={current.bucket ?? ""} onChange={(e) => go({ bucket: e.target.value })} className={selectCls}>
        <option value="">All buckets</option>
        {(Object.keys(BUCKET_LABEL) as (keyof typeof BUCKET_LABEL)[]).map((b) => (
          <option key={b} value={b}>{BUCKET_LABEL[b]}</option>
        ))}
      </select>
      {active && (
        <button
          type="button"
          onClick={() => {
            setQ("");
            start(() => router.replace(`/${list}`));
          }}
          className="h-9 px-2 text-sm text-stone-500 underline-offset-2 hover:text-stone-900 hover:underline"
        >
          Clear filters
        </button>
      )}
      <span className={`ml-2 text-sm text-stone-500 ${pending ? "opacity-50" : ""}`}>
        {total} {total === 1 ? "case" : "cases"}
      </span>
      <a
        href={`/api/export/${list}${exportParams.size ? `?${exportParams}` : ""}`}
        className="ml-auto inline-flex h-9 items-center rounded-md bg-white px-3 text-sm font-medium text-stone-800 ring-1 ring-stone-300 hover:bg-stone-50"
      >
        Export CSV
      </a>
    </div>
  );
}
