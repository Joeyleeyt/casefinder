// The Ready / Watchlist / Archive page body: filters + one table.
import Link from "next/link";
import { Suspense } from "react";
import { PAGE_SIZE, filterAndSort, loadAll, pageWindow, parseListQuery, statesIn, type ListQuery } from "@/lib/data";
import { SCHEDULE_TIME_ZONE, minGapMs, nextMondayRun } from "@/lib/jobs/lock";
import { LIST_TITLES } from "@/lib/labels";
import type { ListName, Status } from "@/lib/types";
import { FilterBar } from "./filter-bar";
import { RowLink } from "./row-link";
import { EmptyState, PersonLine, ScorePill, TableSkeleton, formatDate } from "./ui";

type SP = Promise<Record<string, string | string[] | undefined>>;

const STATUSES_BY_LIST: Record<ListName, Status[]> = {
  ready: ["sentenced", "appeal_pending"],
  watchlist: ["charged", "trial", "convicted", "unknown"],
  archive: ["charged", "trial", "convicted", "sentenced", "appeal_pending", "unknown"],
};

const EMPTY: Record<ListName, { title: string; body: string }> = {
  ready: { title: "No ready cases yet", body: "Sentenced cases that pass the gates will show up here after the next collection run." },
  watchlist: { title: "Nothing on the watchlist", body: "Open cases that fit the profile will show up here." },
  archive: { title: "The archive is empty", body: "Cases that fail a gate, score low or get rejected end up here." },
};

export function CaseList({ list, searchParams }: { list: ListName; searchParams: SP }) {
  const meta = LIST_TITLES[list];
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-stone-900">{meta.title}</h1>
        <p className="mt-1 text-stone-500">{meta.blurb}</p>
      </div>
      <Suspense fallback={<TableSkeleton />}>
        <CaseListBody list={list} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function CaseListBody({ list, searchParams }: { list: ListName; searchParams: SP }) {
  const sp = await searchParams;
  const query = parseListQuery(sp);
  const { cases, mode } = await loadAll();
  if (mode === "live" && cases.length === 0) {
    return (
      <EmptyState
        title="No cases yet."
        body="The collection runs every morning. New cases show up here after it."
      />
    );
  }
  const rows = filterAndSort(cases, list, query);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const page = Math.min(query.page ?? 1, pages); // a page past the end (e.g. after filtering) shows the last one
  const visible = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const current: Record<string, string> = {};
  for (const k of ["state", "status", "bucket", "q", "sort", "dir"] as const) {
    const v = query[k];
    if (v && !(k === "sort" && v === "score") && !(k === "dir" && v === "desc")) current[k] = String(v);
  }

  const hasFilters = ["state", "status", "bucket", "q"].some((k) => current[k]);
  const nextRecheck = list === "watchlist" ? nextRecheckDate(cases) : "";

  return (
    <div className="space-y-4">
      <FilterBar
        list={list}
        current={current}
        states={statesIn(cases.filter((c) => c.list === list))}
        statuses={STATUSES_BY_LIST[list]}
        total={rows.length}
      />

      {visible.length === 0 ? (
        hasFilters ? (
          <EmptyState title="No cases match these filters" body="Try clearing a filter or searching for something else." />
        ) : (
          <EmptyState {...EMPTY[list]} />
        )
      ) : (
        <div className="overflow-hidden rounded-xl bg-white ring-1 ring-stone-200">
          <table className="w-full text-left text-[15px]">
            <thead className="bg-stone-50 text-xs font-medium tracking-wide text-stone-500 uppercase">
              <tr>
                <SortTh list={list} query={query} col="score" label="Score" className="w-28 pl-5" />
                <SortTh list={list} query={query} col="case" label="Case" />
                <SortTh list={list} query={query} col="state" label="State" className="w-20" />
                <SortTh list={list} query={query} col="agency" label="Agency" className="w-56" />
                <SortTh list={list} query={query} col="verify" label="To verify" className="w-28" />
                {list === "archive" && <th className="w-60 px-3 py-3">Why archived</th>}
                <SortTh
                  list={list}
                  query={query}
                  col="updated"
                  label={list === "watchlist" ? "Next re-check" : "Updated"}
                  className="w-36 pr-5"
                />
              </tr>
            </thead>
            <tbody>
              {visible.map((c) => (
                <RowLink key={c.record.id} href={`/cases/${c.record.id}`}>
                  <td className="py-4 pr-3 pl-5">
                    <div className="flex flex-col items-start gap-1">
                      <ScorePill score={c.score} bucket={c.bucket} />
                      <span className="text-xs text-stone-500">
                        {c.signals_known}/{c.signals_total} known
                      </span>
                    </div>
                  </td>
                  <td className="px-3 py-4">
                    <Link href={`/cases/${c.record.id}`} className="font-semibold text-stone-900 hover:underline">
                      {c.hook}
                    </Link>
                    <div className="mt-1">
                      <PersonLine name={c.primary_suspect?.name ?? "Unknown suspect"} status={c.facts.status} />
                    </div>
                    {(c.badges.length > 0 || c.date_flags.length > 0 || c.record.decision === "approved") && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {c.record.decision === "approved" && (
                          <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-xs font-medium text-emerald-800 ring-1 ring-emerald-200">
                            Approved
                          </span>
                        )}
                        {[...c.badges, ...c.date_flags].map((b) => (
                          <span key={b} className="rounded bg-amber-50 px-1.5 py-0.5 text-xs text-amber-900 ring-1 ring-amber-200">
                            {b}
                          </span>
                        ))}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-4 text-stone-700">{c.facts.state ?? "?"}</td>
                  <td className="px-3 py-4 text-sm text-stone-600">{c.facts.investigating_agency ?? "Unknown"}</td>
                  <td className="px-3 py-4 text-sm">
                    {c.to_verify.length ? (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 whitespace-nowrap text-amber-900">
                        {c.to_verify.length} to verify
                      </span>
                    ) : (
                      <span className="text-stone-400">None</span>
                    )}
                  </td>
                  {list === "archive" && <td className="px-3 py-4 text-sm text-stone-600">{c.archived_why}</td>}
                  <td className="py-4 pr-5 pl-3 text-sm text-stone-600">
                    {list === "watchlist" ? nextRecheck : formatDate(c.record.updated_at)}
                  </td>
                </RowLink>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {pages > 1 && <Pagination list={list} current={current} page={page} pages={pages} total={rows.length} />}
    </div>
  );
}

function Pagination({ list, current, page, pages, total }: { list: ListName; current: Record<string, string>; page: number; pages: number; total: number }) {
  const href = (p: number) => {
    const params = new URLSearchParams(current);
    if (p > 1) params.set("page", String(p));
    const qs = params.toString();
    return `/${list}${qs ? `?${qs}` : ""}`;
  };
  const step = "rounded-md bg-white px-3 py-1.5 ring-1 ring-stone-300 hover:bg-stone-50";
  const off = "rounded-md px-3 py-1.5 text-stone-300 ring-1 ring-stone-200";
  return (
    <nav className="flex flex-wrap items-center justify-between gap-3 text-sm" aria-label="Pages">
      <span className="text-stone-500">
        Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} of {total}
      </span>
      <div className="flex items-center gap-1.5">
        {page > 1 ? <Link href={href(page - 1)} className={step}>Previous</Link> : <span className={off}>Previous</span>}
        {pageWindow(page, pages).map((p, i) =>
          p === null ? (
            <span key={`gap-${i}`} className="px-1 text-stone-400">…</span>
          ) : (
            <Link
              key={p}
              href={href(p)}
              aria-current={p === page ? "page" : undefined}
              className={`rounded-md px-3 py-1.5 ring-1 ${p === page ? "bg-stone-900 text-white ring-stone-900" : "bg-white ring-stone-300 hover:bg-stone-50"}`}
            >
              {p}
            </Link>
          ),
        )}
        {page < pages ? <Link href={href(page + 1)} className={step}>Next</Link> : <span className={off}>Next</span>}
      </div>
    </nav>
  );
}

function SortTh({
  list, query, col, label, className = "",
}: { list: ListName; query: ListQuery; col: NonNullable<ListQuery["sort"]>; label: string; className?: string }) {
  const active = query.sort === col;
  const dir = active && query.dir === "desc" ? "asc" : "desc";
  const params = new URLSearchParams();
  for (const k of ["state", "status", "bucket", "q"] as const) if (query[k]) params.set(k, String(query[k]));
  params.set("sort", col);
  params.set("dir", dir);
  return (
    <th className={`px-3 py-3 ${className}`}>
      <Link href={`/${list}?${params}`} className={`inline-flex items-center gap-1 hover:text-stone-900 ${active ? "text-stone-900" : ""}`}>
        {label}
        <span aria-hidden className="text-[10px]">{active ? (query.dir === "asc" ? "▲" : "▼") : ""}</span>
      </Link>
    </th>
  );
}

/** The Monday the scheduled re-check will next run: every other Monday (cron_min_gap_hours), counted from the last re-check. */
function nextRecheckDate(cases: { record: { rechecked_at?: string } }[]): string {
  let last: string | null = null;
  for (const c of cases) if (c.record.rechecked_at && (!last || c.record.rechecked_at > last)) last = c.record.rechecked_at;
  return formatDate(`${nextMondayRun(last, new Date(), minGapMs("recheck"), SCHEDULE_TIME_ZONE)}T12:00:00Z`);
}
