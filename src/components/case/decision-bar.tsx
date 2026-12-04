"use client";
import { useCallback, useState, useTransition } from "react";
import { approveCase, rejectCase, undoDecision } from "@/app/actions";
import { Toast, type ToastMessage } from "../toast";
import { useSourceTracker } from "./source-tracker";

interface Props {
  caseId: string;
  decision: "approved" | "rejected" | null;
  rejectReason: string | null;
  reasons: string[];
}

const primary =
  "inline-flex h-11 items-center rounded-lg bg-emerald-700 px-5 text-[15px] font-semibold text-white shadow-sm hover:bg-emerald-800 disabled:cursor-not-allowed disabled:bg-stone-300";
const outline =
  "inline-flex h-11 items-center rounded-lg bg-white px-5 text-[15px] font-semibold text-stone-800 ring-1 ring-stone-300 hover:bg-stone-50 disabled:opacity-50";

export function DecisionBar({ caseId, decision, rejectReason, reasons }: Props) {
  const { opened } = useSourceTracker();
  const [pending, start] = useTransition();
  const [dialog, setDialog] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const close = useCallback(() => setToast(null), []);

  const undo = () =>
    start(async () => {
      const r = await undoDecision(caseId);
      setToast(r.ok ? { text: "Decision undone" } : { text: r.error, tone: "error" });
    });

  if (decision) {
    return (
      <div className="flex flex-col items-end gap-2">
        <span
          className={`rounded-lg px-3 py-2 text-sm font-semibold ring-1 ${
            decision === "approved"
              ? "bg-emerald-50 text-emerald-800 ring-emerald-200"
              : "bg-stone-100 text-stone-700 ring-stone-300"
          }`}
        >
          {decision === "approved" ? "✓ Approved for request" : `Rejected: ${rejectReason}`}
        </span>
        <button type="button" onClick={undo} disabled={pending} className="text-sm text-stone-500 underline-offset-2 hover:underline">
          Undo
        </button>
        <Toast toast={toast} onClose={close} />
      </div>
    );
  }

  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex gap-2">
        <button type="button" className={outline} disabled={pending} onClick={() => setDialog(true)}>
          Reject
        </button>
        <button
          type="button"
          className={primary}
          disabled={!opened || pending}
          onClick={() =>
            start(async () => {
              const r = await approveCase(caseId);
              setToast(r.ok ? { text: "Approved. Fill in the checklist below after you contact the agency." } : { text: r.error, tone: "error" });
            })
          }
        >
          Approve
        </button>
      </div>
      {!opened && <p className="text-xs text-stone-500">Open a source before approving.</p>}
      {dialog && (
        <RejectDialog
          reasons={reasons}
          onCancel={() => setDialog(false)}
          onConfirm={(reason, note) =>
            start(async () => {
              const r = await rejectCase(caseId, reason, note);
              setDialog(false);
              setToast(
                r.ok
                  ? { text: "Case rejected and moved to Archive.", action: { label: "Undo", onClick: undo }, ms: 10000 }
                  : { text: r.error, tone: "error" },
              );
            })
          }
          pending={pending}
        />
      )}
      <Toast toast={toast} onClose={close} />
    </div>
  );
}

function RejectDialog({
  reasons, onCancel, onConfirm, pending,
}: { reasons: string[]; onCancel: () => void; onConfirm: (reason: string, note: string) => void; pending: boolean }) {
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4"
      onClick={onCancel}
      role="dialog"
      aria-modal="true"
      aria-labelledby="reject-title"
    >
      <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <h2 id="reject-title" className="text-lg font-semibold text-stone-900">Why reject this case?</h2>
        <p className="mt-1 text-sm text-stone-500">The reason is used later to tune the scoring.</p>
        <fieldset className="mt-4 space-y-1.5">
          {reasons.map((r) => (
            <label key={r} className="flex cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 hover:bg-stone-50">
              <input type="radio" name="reason" value={r} checked={reason === r} onChange={() => setReason(r)} className="size-4 accent-stone-900" />
              <span className="text-[15px] text-stone-800">{r}</span>
            </label>
          ))}
        </fieldset>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Note (optional)"
          rows={2}
          className="mt-3 w-full rounded-md px-3 py-2 text-sm ring-1 ring-stone-300 focus:ring-2 focus:ring-stone-500 focus:outline-none"
        />
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className={outline}>Cancel</button>
          <button
            type="button"
            disabled={!reason || pending}
            onClick={() => onConfirm(reason, note)}
            className="inline-flex h-11 items-center rounded-lg bg-stone-900 px-5 text-[15px] font-semibold text-white hover:bg-stone-800 disabled:cursor-not-allowed disabled:bg-stone-300"
          >
            Reject
          </button>
        </div>
      </div>
    </div>
  );
}
