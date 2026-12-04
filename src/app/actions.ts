"use server";
// Reviewer actions. Every change is written to the audit log.
import { refresh } from "next/cache";
import { reviewConfig } from "@/lib/config";
import { EDITABLE_FIELDS, parseFieldValue } from "@/lib/labels";
import { rebuildCase } from "@/lib/pipeline/merge";
import { mockBatch, runPipeline } from "@/lib/pipeline/run";
import { currentSession } from "@/lib/session";
import { dataMode, mutateStore, seedStore } from "@/lib/store";
import type { CaseRecord, FactKey, Store } from "@/lib/types";

type Result = { ok: true; message?: string } | { ok: false; error: string };

const SIGNED_OUT: Result = { ok: false, error: "You are signed out. Reload the page and sign in again." };

function getCase(store: Store, id: string): CaseRecord {
  const c = store.cases.find((x) => x.id === id);
  if (!c) throw new Error("Case not found");
  return c;
}

function audit(store: Store, action: string, case_id: string | undefined, detail: Record<string, unknown>) {
  store.audit_log.push({ at: new Date().toISOString(), actor: "reviewer", action, case_id, detail });
}

/** Runs a change as the signed-in team member; their name is the actor on the audit entries it adds. */
async function run(fn: (store: Store, who: string) => string | void | Promise<string | void>): Promise<Result> {
  const session = await currentSession(); // checked here too, not only in the proxy
  if (!session) return SIGNED_OUT;
  try {
    const message = await mutateStore(async (store) => {
      const before = store.audit_log.length;
      const result = await fn(store, session.name);
      for (const entry of store.audit_log.slice(before)) if (entry.actor === "reviewer") entry.actor = session.name;
      return result;
    });
    refresh();
    return { ok: true, message: message ?? undefined };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Something went wrong" };
  }
}

export async function approveCase(id: string): Promise<Result> {
  return run((store) => {
    const c = getCase(store, id);
    c.decision = "approved";
    c.reject_reason = null;
    audit(store, "approve", id, {});
  });
}

export async function rejectCase(id: string, reason: string, note: string): Promise<Result> {
  return run((store) => {
    if (!reviewConfig.reject_reasons.includes(reason)) throw new Error("Pick a reason from the list");
    const c = getCase(store, id);
    c.decision = "rejected";
    c.reject_reason = reason;
    if (note.trim()) c.notes = note.trim();
    audit(store, "reject", id, { reason, note });
  });
}

export async function undoDecision(id: string): Promise<Result> {
  return run((store) => {
    const c = getCase(store, id);
    audit(store, "undo_decision", id, { was: c.decision, reason: c.reject_reason });
    c.decision = null;
    c.reject_reason = null;
  });
}

export async function editField(id: string, field: string, raw: string): Promise<Result> {
  return run((store, who) => {
    const def = EDITABLE_FIELDS[field as FactKey];
    if (!def) throw new Error("This field cannot be edited");
    const value = parseFieldValue(def, raw);
    const c = getCase(store, id);
    const before = c.overrides[def.field]?.value ?? c.facts[def.field];
    c.overrides[def.field] = { value, by: who, at: new Date().toISOString() };
    audit(store, "edit_field", id, { field, before, after: value });
  });
}

export async function clearOverride(id: string, field: string): Promise<Result> {
  return run((store) => {
    const c = getCase(store, id);
    delete c.overrides[field as FactKey];
    audit(store, "clear_override", id, { field });
  });
}

export async function saveSecondPass(id: string, key: string, value: boolean | string): Promise<Result> {
  return run((store) => {
    const known = key === "fees_quoted" || reviewConfig.second_pass.some((s) => s.key === key);
    if (!known) throw new Error("Unknown checklist item");
    const c = getCase(store, id);
    c.second_pass[key] = value;
    audit(store, "second_pass", id, { key, value });
  });
}

export async function saveNotes(id: string, notes: string): Promise<Result> {
  return run((store) => {
    const c = getCase(store, id);
    c.notes = notes.trim() || null;
    audit(store, "notes", id, {});
  });
}

/** Moves every source of `otherId` into `targetId`, then deletes `otherId`. */
export async function mergeCases(targetId: string, otherId: string): Promise<Result> {
  return run((store) => {
    if (targetId === otherId) throw new Error("Pick a different case");
    const target = getCase(store, targetId);
    const other = getCase(store, otherId);
    const ids = [...target.item_ids, ...other.item_ids];
    const items = store.items.filter((i) => ids.includes(i.id));
    const rebuilt = rebuildCase(target, items);
    store.cases = store.cases.filter((c) => c.id !== otherId).map((c) => (c.id === targetId ? rebuilt : c));
    audit(store, "merge", targetId, { merged_from: otherId });
    return "Cases merged";
  });
}

/** Moves one source out of a case into a new case of its own. */
export async function splitItem(caseId: string, itemId: string): Promise<Result> {
  return run((store) => {
    const c = getCase(store, caseId);
    if (c.item_ids.length < 2) throw new Error("A case with one source cannot be split");
    const remaining = store.items.filter((i) => c.item_ids.includes(i.id) && i.id !== itemId);
    const moved = store.items.find((i) => i.id === itemId);
    if (!moved) throw new Error("Source not found");
    const rebuilt = rebuildCase(c, remaining);
    const blank: CaseRecord = {
      ...rebuilt, id: `case-split-${Date.now().toString(36)}`, overrides: {}, decision: null,
      reject_reason: null, notes: null, second_pass: {}, youtube_coverage: null,
    };
    const created = rebuildCase(blank, [moved]);
    store.cases = store.cases.map((x) => (x.id === caseId ? rebuilt : x));
    store.cases.push(created);
    audit(store, "split", caseId, { item_id: itemId, new_case: created.id });
    return `Source moved to a new case`;
  });
}

// ---- Demo-only actions ----

export async function runWeeklyRecheck(): Promise<Result> {
  if (dataMode() !== "demo") return { ok: false, error: "The mock re-check only runs in demo mode" };
  return run(async (store) => {
    const before = store.items.length;
    const r = await runPipeline(store, mockBatch("recheck"));
    const added = store.items.length - before;
    return added
      ? `Re-check found ${added} new item(s). ${r.log.map((l) => l.detail).join(" ")}`
      : "Re-check ran. No new items (already applied, reset the demo to try again).";
  });
}

export async function resetDemo(): Promise<Result> {
  if (dataMode() !== "demo") return { ok: false, error: "Reset only exists in demo mode" };
  if (!(await currentSession())) return SIGNED_OUT;
  try {
    await seedStore();
    refresh();
    return { ok: true, message: "Demo data reset" };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Reset failed" };
  }
}
