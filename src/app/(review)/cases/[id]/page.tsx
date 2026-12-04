import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { DecisionBar } from "@/components/case/decision-bar";
import { FactRow } from "@/components/case/fact-row";
import { MergeButton, SplitButton } from "@/components/case/merge-split";
import { SecondPassChecklist } from "@/components/case/second-pass";
import { SourceLink, SourceTracker } from "@/components/case/source-tracker";
import { BucketTag, Notice, PageSkeleton, PersonLine, ScorePill, Section, StatusBadge, formatDate } from "@/components/ui";
import { reviewConfig } from "@/lib/config";
import { loadAll, mergedInto } from "@/lib/data";
import { EDITABLE_FIELDS, LIST_TITLES, humanize, isAccused } from "@/lib/labels";
import type { EvaluatedCase, FactKey, Signal } from "@/lib/types";

export default function CasePage({ params }: PageProps<"/cases/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <CaseDetail params={params} />
    </Suspense>
  );
}

async function CaseDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { store, cases } = await loadAll(["cases", "items"]);
  const c = cases.find((x) => x.record.id === id);
  if (!c) {
    // An old link to a case that was merged into another one: go to that case.
    const { store: log } = await loadAll(["audit_log"]);
    const to = mergedInto(log.audit_log, id);
    if (to && cases.some((x) => x.record.id === to)) redirect(`/cases/${to}`);
    notFound();
  }

  const { facts, record } = c;
  const ev = (f: FactKey) => record.evidence[f]?.[0];
  const fact = (f: FactKey, label?: string, copy = false) => (
    <FactRow
      key={f}
      caseId={record.id}
      label={label ?? EDITABLE_FIELDS[f]?.label ?? humanize(f)}
      value={facts[f]}
      evidence={ev(f)}
      def={EDITABLE_FIELDS[f]}
      override={record.overrides[f]}
      copy={copy}
    />
  );
  const items = store.items
    .filter((i) => record.item_ids.includes(i.id))
    .sort((a, b) => b.published_at.localeCompare(a.published_at));
  const others = cases
    .filter((x) => x.record.id !== record.id)
    .map((x) => ({
      id: x.record.id,
      label: `${x.primary_suspect?.name ?? "Unknown"} · victim ${x.facts.victims.map((v) => v.name).join(", ") || "unknown"} · ${x.facts.state ?? "?"}`,
    }));

  return (
    <SourceTracker caseId={record.id}>
      <div className="space-y-6">
        <Link href={`/${c.list}`} className="text-sm text-stone-500 hover:text-stone-900">
          ← Back to {LIST_TITLES[c.list].title}
        </Link>

        {/* 1. Header */}
        <header className="flex flex-wrap items-start justify-between gap-6 rounded-xl bg-white p-6 ring-1 ring-stone-200">
          <div className="flex min-w-0 flex-1 gap-4">
            <ScorePill score={c.score} bucket={c.bucket} size="lg" />
            <div className="min-w-0">
              <h1 className="text-xl leading-snug font-semibold text-stone-900">{c.hook}</h1>
              <div className="mt-2">
                <PersonLine name={c.primary_suspect?.name ?? "Unknown suspect"} status={facts.status} />
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-stone-600">
                <span>
                  Score {c.score} · {c.signals_known} of {c.signals_total} signals known
                </span>
                <BucketTag bucket={c.bucket} />
                {c.badges.map((b) => (
                  <span key={b} className="rounded bg-amber-50 px-1.5 py-0.5 text-xs text-amber-900 ring-1 ring-amber-200">{b}</span>
                ))}
              </div>
            </div>
          </div>
          <DecisionBar
            caseId={record.id}
            decision={record.decision}
            rejectReason={record.reject_reason}
            reasons={reviewConfig.reject_reasons}
          />
        </header>

        {c.archived_why && (
          <Notice tone={c.gates.some((g) => g.result === "fail") && !record.decision ? "danger" : "neutral"}>In Archive. {c.archived_why}</Notice>
        )}
        {c.date_flags.map((f) => (
          <Notice key={f} tone="warn">{f}. This case is sorted lower.</Notice>
        ))}

        {/* Second pass, shown once approved */}
        {record.decision === "approved" && (
          <Section title="Second pass: after contacting the agency" hint="Tick what the agency confirms. Saved automatically.">
            <SecondPassChecklist caseId={record.id} items={reviewConfig.second_pass} values={record.second_pass} />
          </Section>
        )}

        {/* 2. Why this score */}
        <Section title="Why this score" hint="Every point comes with the sentence it is based on.">
          <ScoreBreakdown c={c} />
        </Section>

        {/* 3. To verify + gates */}
        <Section title="Checks" hint="The seven hard gates. Unknowns stay in and are listed to verify.">
          <div className="flex flex-wrap gap-2">
            {c.gates.map((g) => (
              <span
                key={g.id}
                title={g.detail}
                className={`rounded-md px-2.5 py-1 text-sm ring-1 ${
                  g.result === "pass"
                    ? "bg-emerald-50 text-emerald-800 ring-emerald-200"
                    : g.result === "fail"
                      ? "bg-red-50 text-red-800 ring-red-200"
                      : "bg-amber-50 text-amber-900 ring-amber-200"
                }`}
              >
                {g.result === "pass" ? "✓" : g.result === "fail" ? "✕" : "?"} {g.name}
              </span>
            ))}
          </div>
          {c.to_verify.length > 0 && (
            <div className="mt-4 rounded-lg bg-amber-50 px-4 py-3 ring-1 ring-amber-200">
              <p className="text-sm font-semibold text-amber-900">To verify</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-amber-900">
                {c.to_verify.map((v) => (
                  <li key={v}>{v}</li>
                ))}
              </ul>
            </div>
          )}
        </Section>

        {/* 4. Key facts */}
        <Section title="Key facts" hint="Hover a fact and click ✎ to correct it. Edits are logged.">
          <dl>
            <PeopleRow label="Suspect(s)" c={c} kind="suspects" />
            <PeopleRow label="Victim(s)" c={c} kind="victims" />
            {fact("relationship")}
            {fact("cover_story_type")}
            {fact("cover_story_text")}
            <FactRow caseId={record.id} label="Evidence police hold" value={facts.contradicting_evidence} evidence={ev("contradicting_evidence")} />
            {fact("motive")}
            {fact("family_involved")}
            {fact("suspect_interviewed")}
            {fact("confessed_immediately")}
            {fact("invoked_counsel")}
            {fact("interview_played_in_court")}
            {fact("arrested_at_scene")}
            {fact("interpreter_or_non_english")}
            <FactRow caseId={record.id} label="Other recordings" value={facts.other_recordings} />
            {fact("status")}
            {fact("sentence_text")}
            <FactRow caseId={record.id} label="Crime date and place" value={[formatDate(facts.crime_date), facts.city, facts.county && `${facts.county} County`, facts.state].filter(Boolean).join(", ")} />
            <FactRow caseId={record.id} label="Interview date" value={facts.interview_date ? formatDate(facts.interview_date) : null} />
            <FactRow caseId={record.id} label="Sentence date" value={facts.sentence_date ? formatDate(facts.sentence_date) : null} />
          </dl>
        </Section>

        {/* 5. Records request info */}
        <Section title="Records request info" hint="What you need to request the file.">
          <dl>
            {fact("investigating_agency", undefined, true)}
            {fact("agency_case_number", undefined, true)}
            {fact("court_case_number", undefined, true)}
            {fact("prosecuting_office", undefined, true)}
          </dl>
        </Section>

        {/* 6. YouTube coverage */}
        <Section title="YouTube coverage" hint="Existing videos on this case. Over 500,000 views costs 20 points.">
          {record.youtube_coverage === null ? (
            <p className="text-sm text-stone-500">Not checked yet.</p>
          ) : record.youtube_coverage.length === 0 ? (
            <p className="text-sm text-stone-500">No coverage found.</p>
          ) : (
            <ul className="space-y-2">
              {record.youtube_coverage.map((v) => (
                <li key={v.url} className="flex flex-wrap items-baseline gap-x-3 text-[15px]">
                  <span className="font-medium text-stone-900">{v.title}</span>
                  <span className="text-sm text-stone-500">{v.channel}</span>
                  <span className="text-sm text-stone-700 tabular-nums">{v.views.toLocaleString("en-US")} views</span>
                  <SourceLink href={v.url}>watch ↗</SourceLink>
                </li>
              ))}
            </ul>
          )}
        </Section>

        {/* 7. Sources and history */}
        <details className="group rounded-xl bg-white ring-1 ring-stone-200">
          <summary className="flex cursor-pointer list-none items-center justify-between p-6">
            <span>
              <span className="text-base font-semibold text-stone-900">Sources and history</span>
              <span className="ml-2 text-sm text-stone-500">
                {items.length} {items.length === 1 ? "source" : "sources"} · {record.status_history.length} status updates
              </span>
            </span>
            <span className="text-stone-400 transition-transform group-open:rotate-180">▾</span>
          </summary>
          <div className="space-y-6 border-t border-stone-100 p-6">
            <ul className="space-y-4">
              {items.map((i) => (
                <li key={i.id} className="rounded-lg bg-stone-50 p-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-medium text-stone-900">{i.title}</span>
                    <SplitButton caseId={record.id} itemId={i.id} disabled={items.length < 2} />
                  </div>
                  <p className="mt-0.5 text-sm text-stone-500">
                    {i.publisher} · {humanize(i.source_type)} · {formatDate(i.published_at)}
                  </p>
                  <p className="mt-2 text-sm text-stone-700">{i.excerpt}</p>
                  <div className="mt-2">
                    <SourceLink href={i.url}>Open source ↗</SourceLink>
                  </div>
                </li>
              ))}
            </ul>
            <div>
              <p className="text-sm font-semibold text-stone-900">Status history</p>
              <ol className="mt-2 space-y-1 text-sm text-stone-700">
                {record.status_history.map((s, idx) => (
                  <li key={idx} className="flex items-center gap-2">
                    <span className="w-28 text-stone-500">{formatDate(s.source_date)}</span>
                    <StatusBadge status={s.status} />
                  </li>
                ))}
              </ol>
            </div>
            <MergeButton caseId={record.id} others={others} />
          </div>
        </details>
      </div>
    </SourceTracker>
  );
}

function ScoreBreakdown({ c }: { c: EvaluatedCase }) {
  const counted = c.signals.filter((s) => s.applied);
  const notMet = c.signals.filter((s) => !s.applied && s.known);
  const unknown = c.signals.filter((s) => !s.applied && !s.known);
  return (
    <div className="space-y-5">
      <ul className="space-y-3">
        {counted.map((s) => (
          <SignalLine key={s.key} s={s} />
        ))}
        {counted.length === 0 && <li className="text-sm text-stone-500">No signals scored yet.</li>}
      </ul>
      {notMet.length > 0 && (
        <div>
          <p className="text-xs font-medium tracking-wide text-stone-400 uppercase">Known, no points</p>
          <ul className="mt-1.5 space-y-1 text-sm text-stone-500">
            {notMet.map((s) => (
              <li key={s.key}>
                {s.label}: {s.why}
              </li>
            ))}
          </ul>
        </div>
      )}
      {unknown.length > 0 && (
        <div>
          <p className="text-xs font-medium tracking-wide text-stone-400 uppercase">Not known yet</p>
          <p className="mt-1.5 text-sm text-stone-400">{unknown.map((s) => s.label).join(" · ")}</p>
        </div>
      )}
    </div>
  );
}

function SignalLine({ s }: { s: Signal }) {
  const neg = s.points < 0;
  return (
    <li className="flex gap-3">
      <span
        className={`w-12 shrink-0 text-right font-semibold tabular-nums ${neg ? "text-stone-500" : "text-emerald-700"}`}
      >
        {neg ? "−" : "+"}
        {Math.abs(s.points)}
      </span>
      <div className="min-w-0">
        <p className="text-[15px] text-stone-900">
          <span className="font-medium">{s.label}</span>
          <span className="text-stone-600">: {s.why}</span>
        </p>
        {s.evidence && (
          <p className="mt-0.5 text-sm text-stone-500">
            <span className="italic">“{s.evidence.quote}”</span> <SourceLink href={s.evidence.url}>{s.evidence.publisher} ↗</SourceLink>
          </p>
        )}
      </div>
    </li>
  );
}

function PeopleRow({ label, c, kind }: { label: string; c: EvaluatedCase; kind: "suspects" | "victims" }) {
  return (
    <div className="grid grid-cols-[11rem_1fr] gap-4 border-t border-stone-100 py-3 first:border-t-0 first:pt-0">
      <dt className="pt-0.5 text-sm text-stone-500">{label}</dt>
      <dd className="space-y-1">
        {kind === "suspects"
          ? c.facts.suspects.map((s) => (
              <div key={s.name} className="flex flex-wrap items-center gap-2 text-[15px]">
                <PersonLine name={s.name} status={c.facts.status} />
                <span className="text-sm text-stone-500">
                  {[s.age != null ? `age ${s.age}` : null, s.sex !== "unknown" ? s.sex : null, s.role === "codefendant" ? "co-defendant" : null]
                    .filter(Boolean)
                    .join(", ")}
                </span>
              </div>
            ))
          : c.facts.victims.map((v, i) => (
              <div key={i} className="text-[15px] text-stone-900">
                {v.name ?? "Unnamed victim"}
                <span className="ml-2 text-sm text-stone-500">
                  {[v.age != null ? `age ${v.age}` : null, v.survived === "yes" ? "survived" : null].filter(Boolean).join(", ")}
                </span>
              </div>
            ))}
        {kind === "suspects" && c.facts.suspects.some(() => isAccused(c.facts.status)) && (
          <p className="text-xs text-stone-500">Not convicted: shown as accused. Facts are what sources report, not findings.</p>
        )}
      </dd>
    </div>
  );
}
