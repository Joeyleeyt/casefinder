// Small presentational pieces shared across pages (no client JS).
import { BUCKET_LABEL, STATUS_LABEL, isAccused } from "@/lib/labels";
import type { Bucket, Status } from "@/lib/types";

const BUCKET_STYLE: Record<Bucket, string> = {
  shortlist: "bg-emerald-100 text-emerald-800 ring-emerald-200",
  review: "bg-amber-100 text-amber-800 ring-amber-200",
  archive: "bg-stone-100 text-stone-600 ring-stone-200",
};

export function ScorePill({ score, bucket, size = "md" }: { score: number; bucket: Bucket; size?: "md" | "lg" }) {
  return (
    <span
      title={`${BUCKET_LABEL[bucket]} (score ${score})`}
      className={`inline-flex items-center justify-center rounded-full font-semibold tabular-nums ring-1 ${BUCKET_STYLE[bucket]} ${
        size === "lg" ? "h-12 min-w-12 px-3 text-xl" : "h-8 min-w-10 px-2.5 text-sm"
      }`}
    >
      {score}
    </span>
  );
}

export function BucketTag({ bucket }: { bucket: Bucket }) {
  return (
    <span className={`rounded-md px-2 py-0.5 text-xs font-medium ring-1 ${BUCKET_STYLE[bucket]}`}>
      {BUCKET_LABEL[bucket]}
    </span>
  );
}

export function StatusBadge({ status }: { status: Status }) {
  const tone =
    status === "sentenced" || status === "appeal_pending"
      ? "bg-sky-50 text-sky-800 ring-sky-200"
      : status === "unknown"
        ? "bg-stone-100 text-stone-700 ring-stone-200"
        : "bg-violet-50 text-violet-800 ring-violet-200";
  return (
    <span className={`whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-medium ring-1 ${tone}`}>
      {STATUS_LABEL[status]}
    </span>
  );
}

/** "Jane Doe · Accused · Trial": status is always shown next to a name. */
export function PersonLine({ name, status }: { name: string; status: Status }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm text-stone-600">
      <span className="font-medium text-stone-800">{name}</span>
      {isAccused(status) && (
        <>
          <span aria-hidden>·</span>
          <span className="font-medium text-violet-700">Accused</span>
        </>
      )}
      <span aria-hidden>·</span>
      <StatusBadge status={status} />
    </span>
  );
}

/** Red ("danger") is reserved for a failed gate (spec 13: colors carry meaning only). */
export function Notice({ tone, children }: { tone: "info" | "warn" | "danger" | "neutral"; children: React.ReactNode }) {
  const style = {
    neutral: "bg-stone-100 text-stone-700 ring-stone-200",
    info: "bg-sky-50 text-sky-900 ring-sky-200",
    warn: "bg-amber-50 text-amber-900 ring-amber-200",
    danger: "bg-red-50 text-red-900 ring-red-200",
  }[tone];
  return <div className={`rounded-lg px-4 py-3 text-sm ring-1 ${style}`}>{children}</div>;
}

export function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl bg-white p-6 ring-1 ring-stone-200">
      <h2 className="text-base font-semibold text-stone-900">{title}</h2>
      {hint && <p className="mt-0.5 text-sm text-stone-500">{hint}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

export function EmptyState({ title, body }: { title: string; body: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-stone-300 bg-white px-6 py-14 text-center">
      <p className="font-medium text-stone-800">{title}</p>
      <p className="mt-1 text-sm text-stone-500">{body}</p>
    </div>
  );
}

export function TableSkeleton() {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="Loading cases">
      <div className="h-10 w-full animate-pulse rounded-lg bg-stone-200/70" />
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="h-16 w-full animate-pulse rounded-lg bg-stone-200/50" />
      ))}
    </div>
  );
}

export function PageSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading case">
      <div className="h-28 animate-pulse rounded-xl bg-stone-200/60" />
      <div className="h-64 animate-pulse rounded-xl bg-stone-200/50" />
      <div className="h-64 animate-pulse rounded-xl bg-stone-200/40" />
    </div>
  );
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "Unknown";
  const d = new Date(iso);
  return d.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
}
