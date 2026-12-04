"use client";
// Demo-only controls: simulate the weekly re-check, or reset the mock data.
import { useCallback, useState, useTransition } from "react";
import { resetDemo, runWeeklyRecheck } from "@/app/actions";
import { Toast, type ToastMessage } from "./toast";

export function DemoMenu() {
  const [pending, start] = useTransition();
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const close = useCallback(() => setToast(null), []);

  const go = (fn: () => Promise<{ ok: boolean; message?: string; error?: string }>) =>
    start(async () => {
      const r = await fn();
      setToast(r.ok ? { text: r.message ?? "Done", ms: 8000 } : { text: r.error ?? "Failed", tone: "error" });
    });

  return (
    <>
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={pending}
          onClick={() => go(runWeeklyRecheck)}
          className="rounded-md px-2.5 py-1.5 text-sm text-stone-600 ring-1 ring-stone-300 hover:bg-stone-50 disabled:opacity-50"
        >
          Run weekly re-check
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            if (confirm("Reset all demo data? Your approvals, rejections and edits will be cleared.")) go(resetDemo);
          }}
          className="rounded-md px-2.5 py-1.5 text-sm text-stone-600 ring-1 ring-stone-300 hover:bg-stone-50 disabled:opacity-50"
        >
          Reset demo
        </button>
      </div>
      <Toast toast={toast} onClose={close} />
    </>
  );
}
