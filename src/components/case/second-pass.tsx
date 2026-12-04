"use client";
// Second-pass checklist, filled in by hand after contact with the agency. Saves on every change.
import { useState, useTransition } from "react";
import { saveSecondPass } from "@/app/actions";
import type { SecondPass } from "@/lib/types";

interface Props {
  caseId: string;
  items: { key: string; label: string; required: boolean }[];
  values: SecondPass;
}

export function SecondPassChecklist({ caseId, items, values }: Props) {
  const [state, setState] = useState<SecondPass>(values);
  const [fees, setFees] = useState(String(values.fees_quoted ?? ""));
  const [pending, start] = useTransition();
  const [saved, setSaved] = useState<string | null>(null);

  const save = (key: string, value: boolean | string) => {
    setState((s) => ({ ...s, [key]: value }));
    start(async () => {
      const r = await saveSecondPass(caseId, key, value);
      setSaved(r.ok ? "Saved" : r.error);
    });
  };

  const requiredDone = items.filter((i) => i.required).every((i) => state[i.key] === true);

  return (
    <div className="space-y-4">
      <div
        className={`rounded-lg px-4 py-3 text-sm font-medium ring-1 ${
          requiredDone ? "bg-emerald-50 text-emerald-900 ring-emerald-200" : "bg-stone-50 text-stone-700 ring-stone-200"
        }`}
      >
        {requiredDone ? "Go: all three required items are confirmed." : "Not a go yet: the first three items are required."}
      </div>
      <ul className="space-y-1">
        {items.map((i) => (
          <li key={i.key}>
            <label className="flex cursor-pointer items-start gap-3 rounded-md px-2 py-2 hover:bg-stone-50">
              <input
                type="checkbox"
                checked={state[i.key] === true}
                onChange={(e) => save(i.key, e.target.checked)}
                className="mt-0.5 size-4 accent-emerald-700"
              />
              <span className="text-[15px] text-stone-800">
                {i.label}
                {i.required && <span className="ml-2 text-xs font-medium text-emerald-700">Required for a go</span>}
              </span>
            </label>
          </li>
        ))}
      </ul>
      <label className="block px-2">
        <span className="text-sm text-stone-600">Fees quoted by the agency</span>
        <input
          value={fees}
          onChange={(e) => setFees(e.target.value)}
          onBlur={() => fees !== String(state.fees_quoted ?? "") && save("fees_quoted", fees)}
          placeholder="e.g. $45 for video, 2–3 weeks"
          className="mt-1 block h-9 w-80 rounded-md px-3 text-sm ring-1 ring-stone-300 focus:ring-2 focus:ring-stone-500 focus:outline-none"
        />
      </label>
      <p className="h-4 px-2 text-xs text-stone-400">{pending ? "Saving…" : saved}</p>
    </div>
  );
}
