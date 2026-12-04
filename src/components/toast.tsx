"use client";
import { useEffect } from "react";

export interface ToastMessage {
  text: string;
  tone?: "ok" | "error";
  action?: { label: string; onClick: () => void };
  ms?: number;
}

/** A single toast in the bottom-right corner. Disappears after `ms` (default 5s). */
export function Toast({ toast, onClose }: { toast: ToastMessage | null; onClose: () => void }) {
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(onClose, toast.ms ?? 5000);
    return () => clearTimeout(t);
  }, [toast, onClose]);

  if (!toast) return null;
  return (
    <div
      role="status"
      className={`fixed right-6 bottom-6 z-50 flex max-w-md items-center gap-4 rounded-lg px-4 py-3 text-sm shadow-lg ${
        toast.tone === "error" ? "bg-red-700 text-white" : "bg-stone-900 text-white"
      }`}
    >
      <span>{toast.text}</span>
      {toast.action && (
        <button
          type="button"
          onClick={() => {
            toast.action!.onClick();
            onClose();
          }}
          className="font-semibold underline underline-offset-2 hover:no-underline"
        >
          {toast.action.label}
        </button>
      )}
      <button type="button" onClick={onClose} aria-label="Dismiss" className="ml-1 text-white/60 hover:text-white">
        ✕
      </button>
    </div>
  );
}
