// What happened to every collected item in each pipeline run, plus collection and AI cost stats.
import Link from "next/link";
import { Suspense } from "react";
import { TableSkeleton, formatDate } from "@/components/ui";
import { loadAll } from "@/lib/data";
import type { AiCallLog, Collector, Run, RunLogEntry } from "@/lib/types";

const OUTCOME: Record<RunLogEntry["outcome"], { label: string; tone: string }> = {
  new_case: { label: "New case", tone: "bg-emerald-50 text-emerald-800 ring-emerald-200" },
  merged: { label: "Merged", tone: "bg-sky-50 text-sky-800 ring-sky-200" },
  dropped_prefilter: { label: "Dropped: keywords", tone: "bg-stone-100 text-stone-600 ring-stone-200" },
  dropped_relevance: { label: "Dropped: not relevant", tone: "bg-stone-100 text-stone-600 ring-stone-200" },
  dropped_gate_juvenile: { label: "Dropped: juvenile", tone: "bg-red-50 text-red-800 ring-red-200" },
  blocked_acquitted: { label: "Removed: acquitted", tone: "bg-red-50 text-red-800 ring-red-200" },
  needs_review: { label: "Needs review", tone: "bg-amber-50 text-amber-900 ring-amber-200" },
  text_unavailable: { label: "Text unavailable", tone: "bg-violet-50 text-violet-800 ring-violet-200" },
  ai_error: { label: "AI error: retry", tone: "bg-orange-50 text-orange-900 ring-orange-200" },
};

const SOURCE: Record<Collector, string> = {
  serper: "Serper",
  rss: "Google News RSS",
  agency: "Agency feed",
  mock: "Mock",
};

const usd = (n: number) => `$${n < 0.01 ? n.toFixed(5) : n.toFixed(4)}`;

export default function PipelinePage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-stone-900">Pipeline log</h1>
        <p className="mt-1 text-stone-500">
          Every collected item and what happened to it: collect → keyword filter → fetch text → AI relevance filter →
          extract → check quotes → merge → gates → score.
        </p>
      </div>
      <Suspense fallback={<TableSkeleton />}>
        <Runs />
      </Suspense>
    </div>
  );
}

async function Runs() {
  const { store, mode } = await loadAll(["runs"]);
  if (store.runs.length === 0) {
    return (
      <p className="text-stone-500">
        No runs yet.{" "}
        {mode === "live" && (
          <>
            Run <code className="rounded bg-stone-100 px-1 py-0.5 text-stone-700">npm run pipeline</code> to collect.
          </>
        )}
      </p>
    );
  }
  return (
    <div className="space-y-8">
      {store.runs.map((run) => (
        <RunSection key={run.id} run={run} />
      ))}
      {mode === "demo" && (
        <p className="text-xs text-stone-400">
          Items are processed oldest first. Mock article dates range from {formatDate("2020-10-15")} to{" "}
          {formatDate("2026-11-24")}.
        </p>
      )}
    </div>
  );
}

function RunSection({ run }: { run: Run }) {
  const shown = run.log.filter((e) => e.outcome !== "dropped_prefilter");
  const keywordDrops = run.log.filter((e) => e.outcome === "dropped_prefilter");
  const callsByItem = new Map<string, AiCallLog[]>();
  for (const c of run.ai_calls ?? []) {
    if (c.item_id) callsByItem.set(c.item_id, [...(callsByItem.get(c.item_id) ?? []), c]);
  }

  return (
    <section className="overflow-hidden rounded-xl bg-white ring-1 ring-stone-200">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-stone-100 px-5 py-4">
        <h2 className="font-semibold text-stone-900">
          Run {run.id.replace("run-", "#")}
          {run.kind === "recheck" ? " · Watchlist re-check" : run.kind === "backfill" ? " · Backfill" : ""} · {run.items_in}{" "}
          {run.items_in === 1 ? "item" : "items"}
        </h2>
        <span className="text-sm text-stone-500">{new Date(run.finished_at).toLocaleString("en-US")}</span>
      </div>

      {(run.collect || run.ai_calls) && <RunStats run={run} />}

      <ul>
        {shown.map((e) => (
          <LogRow key={e.item_id} e={e} calls={callsByItem.get(e.item_id)} />
        ))}
      </ul>

      {keywordDrops.length > 0 && (
        <details className="border-t border-stone-100 px-5 py-3 text-sm text-stone-600">
          <summary className="cursor-pointer">{keywordDrops.length} dropped at the keyword filter (no AI call)</summary>
          <ul className="mt-2 space-y-1">
            {keywordDrops.map((e) => (
              <li key={e.item_id}>
                {e.title} <span className="text-stone-400">· {e.publisher}{e.source ? ` · ${SOURCE[e.source]}` : ""}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function LogRow({ e, calls }: { e: RunLogEntry; calls?: AiCallLog[] }) {
  const o = OUTCOME[e.outcome];
  const tokensIn = calls?.reduce((n, c) => n + c.input_tokens, 0) ?? 0;
  const tokensOut = calls?.reduce((n, c) => n + c.output_tokens, 0) ?? 0;
  const cost = calls?.reduce((n, c) => n + c.cost_usd, 0) ?? 0;
  return (
    <li className="flex flex-wrap items-start gap-x-4 gap-y-1 border-t border-stone-100 px-5 py-3 first:border-t-0">
      <span className={`w-40 shrink-0 rounded-md px-2 py-0.5 text-center text-xs font-medium ring-1 ${o.tone}`}>{o.label}</span>
      <div className="min-w-0 flex-1">
        <p className="text-[15px] text-stone-900">
          {e.case_id ? (
            <Link href={`/cases/${e.case_id}`} className="hover:underline">
              {e.title}
            </Link>
          ) : (
            e.title
          )}
        </p>
        <p className="text-sm text-stone-500">
          {e.publisher}
          {e.source && <> · <span className="text-stone-600">{SOURCE[e.source]}</span></>} · {e.detail}
        </p>
        {calls && calls.length > 0 && (
          <p className="mt-0.5 text-xs text-stone-400">
            AI: {calls.map((c) => c.step).join(" + ")} · {tokensIn.toLocaleString("en-US")} in /{" "}
            {tokensOut.toLocaleString("en-US")} out · {usd(cost)}
          </p>
        )}
        {e.quote_problems.map((p) => (
          <p key={p} className="mt-1 text-sm text-amber-800">⚠ {p}</p>
        ))}
      </div>
    </li>
  );
}

function RunStats({ run }: { run: Run }) {
  const c = run.collect;
  const calls = run.ai_calls ?? [];
  const steps = (["relevance", "extract", "hook"] as const).map((step) => {
    const s = calls.filter((x) => x.step === step);
    return {
      step,
      n: s.length,
      in: s.reduce((n, x) => n + x.input_tokens, 0),
      out: s.reduce((n, x) => n + x.output_tokens, 0),
      cost: s.reduce((n, x) => n + x.cost_usd, 0),
    };
  });
  const total = steps.reduce((n, s) => n + s.cost, 0);
  const aiItems = new Set(calls.filter((x) => x.item_id).map((x) => x.item_id)).size;
  const domains = Object.entries(c?.text_unavailable_domains ?? {}).sort((a, b) => b[1].count - a[1].count);
  const notes = [...(c?.notes ?? []), ...(run.ai_notes ?? [])];

  return (
    <div className="grid gap-4 border-b border-stone-100 bg-stone-50/60 px-5 py-4 text-sm text-stone-700 md:grid-cols-2">
      {c && (
        <div className="space-y-1">
          <p className="font-medium text-stone-900">Collection</p>
          <p>
            {Object.entries(c.by_collector)
              .map(([k, v]) => `${SOURCE[k as Collector]} ${v}`)
              .join(" · ") || "Nothing collected"}
          </p>
          <p>
            Serper calls: {c.serper_calls} of {c.serper_max_calls}
            {c.used_rss_fallback && <span className="text-amber-800"> · switched to Google News RSS</span>}
          </p>
          <p>
            Already stored {c.already_seen} · duplicates {c.duplicates.length} · keyword-dropped {c.prefilter_dropped} · left for a later
            run {c.left_for_later}
          </p>
          {domains.length > 0 && (
            <p>
              Text unavailable:{" "}
              {domains
                .slice(0, 6)
                .map(([d, v]) => `${d} ×${v.count} (${v.reasons.join(", ")})`)
                .join("; ")}
            </p>
          )}
          {c.duplicates.length > 0 && (
            <details>
              <summary className="cursor-pointer text-stone-500">Syndicated duplicates</summary>
              <ul className="mt-1 space-y-0.5 text-xs text-stone-500">
                {c.duplicates.map((d) => (
                  <li key={d.url}>
                    {d.title} · {d.publisher} (same story as {d.duplicate_of})
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
      {calls.length > 0 && (
        <div className="space-y-1">
          <p className="font-medium text-stone-900">AI tokens and estimated cost</p>
          {steps
            .filter((s) => s.n > 0)
            .map((s) => (
              <p key={s.step}>
                {s.step}: {s.n} calls · {s.in.toLocaleString("en-US")} in / {s.out.toLocaleString("en-US")} out · {usd(s.cost)}
              </p>
            ))}
          <p className="font-medium">
            Total {usd(total)}
            {aiItems > 0 && <> · {usd((total / aiItems) * 1000)} per 1,000 items sent to AI</>}
          </p>
          <p className="text-xs text-stone-400">Prices from config/ai.json (OpenLux snapshot 2026-12-02, verify).</p>
        </div>
      )}
      {notes.length > 0 && (
        <ul className="space-y-0.5 text-xs text-amber-900 md:col-span-2">
          {notes.map((n) => (
            <li key={n}>• {n}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
