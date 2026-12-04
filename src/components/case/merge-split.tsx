"use client";
// Fixes wrong matches: merge another case into this one, or move one source out.
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { mergeCases, splitItem } from "@/app/actions";

export function MergeButton({ caseId, others }: { caseId: string; others: { id: string; label: string }[] }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const matches = others.filter((o) => o.label.toLowerCase().includes(q.toLowerCase())).slice(0, 8);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded-md bg-white px-3 py-1.5 text-sm text-stone-700 ring-1 ring-stone-300 hover:bg-stone-50"
      >
        Merge with another case…
      </button>
      {open && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4" onClick={() => setOpen(false)} role="dialog" aria-modal="true">
          <div className="w-full max-w-lg rounded-xl bg-white p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-lg font-semibold text-stone-900">Merge with another case</h2>
            <p className="mt-1 text-sm text-stone-500">
              The other case&apos;s sources move into this one, and the other case is removed.
            </p>
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search by suspect or victim name"
              className="mt-4 h-10 w-full rounded-md px-3 text-sm ring-1 ring-stone-300 focus:ring-2 focus:ring-stone-500 focus:outline-none"
            />
            <ul className="mt-3 max-h-72 space-y-1 overflow-auto">
              {matches.map((o) => (
                <li key={o.id}>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() =>
                      confirm(`Merge "${o.label}" into this case?`) &&
                      start(async () => {
                        const r = await mergeCases(caseId, o.id);
                        if (r.ok) setOpen(false);
                        else setError(r.error);
                      })
                    }
                    className="w-full rounded-md px-3 py-2 text-left text-sm hover:bg-stone-100 disabled:opacity-50"
                  >
                    {o.label}
                  </button>
                </li>
              ))}
              {matches.length === 0 && <li className="px-3 py-2 text-sm text-stone-400">No matching cases</li>}
            </ul>
            {error && <p className="mt-2 text-sm text-red-700">{error}</p>}
            <div className="mt-4 flex justify-end">
              <button type="button" onClick={() => setOpen(false)} className="rounded-md px-3 py-1.5 text-sm ring-1 ring-stone-300">
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export function SplitButton({ caseId, itemId, disabled }: { caseId: string; itemId: string; disabled: boolean }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  if (disabled) return null;
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() =>
        confirm("Move this source out into a new case of its own?") &&
        start(async () => {
          const r = await splitItem(caseId, itemId);
          if (!r.ok) alert(r.error);
          else router.refresh();
        })
      }
      className="text-xs text-stone-500 underline-offset-2 hover:text-stone-900 hover:underline disabled:opacity-50"
    >
      Move to new case
    </button>
  );
}
