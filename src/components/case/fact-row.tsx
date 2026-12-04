"use client";
// One fact: label, value, supporting quote + source link, and inline editing.
import { useState, useTransition } from "react";
import { clearOverride, editField } from "@/app/actions";
import { humanize, type FieldDef } from "@/lib/labels";
import type { FieldEvidence, ManualOverride } from "@/lib/types";
import { SourceLink } from "./source-tracker";

interface Props {
  caseId: string;
  label: string;
  value: unknown;
  evidence?: FieldEvidence;
  def?: FieldDef; // present = editable
  override?: ManualOverride;
  copy?: boolean;
}

const inputCls = "h-9 rounded-md bg-white px-2.5 text-sm ring-1 ring-stone-300 focus:ring-2 focus:ring-stone-500 focus:outline-none";

export function FactRow({ caseId, label, value, evidence, def, override, copy }: Props) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value == null ? "" : String(value));
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, start] = useTransition();
  const shown = humanize(value);
  const unknown = shown === "Unknown";

  const save = () =>
    start(async () => {
      const r = await editField(caseId, def!.field, draft);
      if (r.ok) {
        setEditing(false);
        setError(null);
      } else setError(r.error);
    });

  return (
    <div className="grid grid-cols-[11rem_1fr] gap-4 border-t border-stone-100 py-3 first:border-t-0 first:pt-0">
      <dt className="pt-0.5 text-sm text-stone-500">{label}</dt>
      <dd className="min-w-0">
        {editing && def ? (
          <div className="flex flex-wrap items-center gap-2">
            {def.kind === "tri" || def.kind === "enum" ? (
              <select value={draft} onChange={(e) => setDraft(e.target.value)} className={inputCls} autoFocus>
                {(def.kind === "tri" ? ["yes", "no", "unknown"] : def.options).map((o) => (
                  <option key={o} value={o}>{humanize(o)}</option>
                ))}
              </select>
            ) : (
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && save()}
                type={def.kind === "number" ? "number" : "text"}
                className={`${inputCls} w-80`}
                autoFocus
              />
            )}
            <button type="button" onClick={save} disabled={pending} className="h-9 rounded-md bg-stone-900 px-3 text-sm font-medium text-white disabled:opacity-50">
              Save
            </button>
            <button type="button" onClick={() => { setEditing(false); setError(null); }} className="h-9 px-2 text-sm text-stone-500 hover:text-stone-900">
              Cancel
            </button>
            {error && <p className="w-full text-sm text-red-700">{error}</p>}
          </div>
        ) : (
          <div className="group flex flex-wrap items-baseline gap-x-2">
            <span className={`text-[15px] ${unknown ? "text-stone-400" : "text-stone-900"}`}>{shown}</span>
            {copy && !unknown && (
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(String(value));
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }}
                className="rounded px-1.5 py-0.5 text-xs text-stone-600 ring-1 ring-stone-300 hover:bg-stone-50"
              >
                {copied ? "Copied" : "Copy"}
              </button>
            )}
            {def && (
              <button
                type="button"
                onClick={() => { setDraft(value == null ? "" : String(value)); setEditing(true); }}
                aria-label={`Edit ${label}`}
                title="Edit"
                className="text-sm text-stone-400 opacity-60 group-hover:opacity-100 hover:text-stone-900"
              >
                ✎
              </button>
            )}
          </div>
        )}
        {override && !editing && (
          <p className="mt-1 text-xs text-amber-800">
            Edited by {override.by} on {new Date(override.at).toLocaleDateString("en-US")}.{" "}
            <button
              type="button"
              disabled={pending}
              onClick={() => start(async () => { await clearOverride(caseId, def?.field ?? ""); })}
              className="underline underline-offset-2"
            >
              Undo edit
            </button>
          </p>
        )}
        {evidence && !override && (
          <p className="mt-1 text-sm text-stone-500">
            <span className="italic">“{evidence.quote}”</span>{" "}
            <SourceLink href={evidence.url}>{evidence.publisher} ↗</SourceLink>
          </p>
        )}
      </dd>
    </div>
  );
}
