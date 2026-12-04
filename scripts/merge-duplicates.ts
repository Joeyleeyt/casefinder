// Phase 2: finds stored cases that are the same case (the merge rules in src/lib/pipeline/merge.ts)
// and merges them. Lists only, unless --apply.
//
// Usage:  npm run merge-duplicates -- [--apply]
//   Groups cases whose facts match (directly or through another case in the group). A group is
//   merged into one case only if no two of its cases contradict each other (suspect, state, victims,
//   crime date) and at most one carries reviewer work (decision, edits, notes, checklist); other groups
//   are listed for a person to merge or leave in the app. Each merge is written to the audit log and
//   can be undone in the app ("Move to new case").
import { parseArgs } from "node:util";
import { applyOverrides, evaluateCase } from "../src/lib/pipeline/evaluate";
import { factsConflict, factsMatch, primarySuspect, rebuildCase } from "../src/lib/pipeline/merge";
import { mutateStore, readStore, storeBackend } from "../src/lib/store";
import type { CaseRecord, Store } from "../src/lib/types";

const { values } = parseArgs({ options: { apply: { type: "boolean", default: false } } });

const hasReviewerWork = (c: CaseRecord) =>
  !!c.decision || Object.keys(c.overrides).length > 0 || !!c.notes?.trim() || Object.keys(c.second_pass).length > 0;

interface Group {
  cases: CaseRecord[];
  why: string[];
  problem: string | null;
}

function findGroups(store: Store): Group[] {
  const cases = store.cases;
  const parent = cases.map((_, i) => i);
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i])));
  const whys = new Map<number, string[]>();
  for (let i = 0; i < cases.length; i++) {
    for (let j = i + 1; j < cases.length; j++) {
      const a = cases[i];
      const b = cases[j];
      const m = factsMatch(applyOverrides(b), applyOverrides(a), {
        incoming: [b.created_at, b.updated_at],
        existing: [a.created_at, a.updated_at],
      });
      if (!m) continue;
      parent[root(j)] = root(i);
      const k = i;
      whys.set(k, [...(whys.get(k) ?? []), `${a.id} ~ ${b.id}: ${m.why}`]);
    }
  }
  const byRoot = new Map<number, number[]>();
  cases.forEach((_, i) => byRoot.set(root(i), [...(byRoot.get(root(i)) ?? []), i]));
  const groups: Group[] = [];
  for (const members of byRoot.values()) {
    if (members.length < 2) continue;
    const gc = members.map((i) => cases[i]);
    let problem: string | null = null;
    for (let x = 0; x < gc.length && !problem; x++) {
      for (let y = x + 1; y < gc.length && !problem; y++) {
        const c = factsConflict(applyOverrides(gc[x]), applyOverrides(gc[y]));
        if (c) problem = `${gc[x].id} vs ${gc[y].id}: ${c}`;
      }
    }
    if (!problem && gc.filter(hasReviewerWork).length > 1) problem = "more than one case has reviewer work (decision, edits, notes or checklist)";
    groups.push({ cases: gc, why: members.flatMap((i) => whys.get(i) ?? []), problem });
  }
  return groups;
}

/** Keep the case with reviewer work, else the one with most sources, else the oldest. */
function pickTarget(g: CaseRecord[]): CaseRecord {
  return [...g].sort(
    (a, b) =>
      Number(hasReviewerWork(b)) - Number(hasReviewerWork(a)) ||
      b.item_ids.length - a.item_ids.length ||
      a.created_at.localeCompare(b.created_at) ||
      a.id.localeCompare(b.id),
  )[0];
}

function describe(c: CaseRecord): string {
  const f = applyOverrides(c);
  const e = evaluateCase(c);
  return `${c.id}  ${primarySuspect(f)?.name ?? "?"} [${f.state ?? "no state"}] victims: ${f.victims.map((v) => v.name).filter(Boolean).join(", ") || "none named"} · ${f.crime_date ?? "no date"} · ${e.list} ${e.score} · ${c.item_ids.length} source(s)`;
}

async function main() {
  const store = await readStore("live");
  console.log(`Store: ${storeBackend("live") === "supabase" ? "Supabase" : ".data/live.json"} (${store.cases.length} cases)\n`);
  const groups = findGroups(store);
  const ok = groups.filter((g) => !g.problem);
  const held = groups.filter((g) => g.problem);

  for (const g of ok) {
    const target = pickTarget(g.cases);
    console.log(`MERGE into ${target.id}:`);
    for (const c of g.cases) console.log(`  ${c.id === target.id ? "*" : " "} ${describe(c)}`);
    for (const w of g.why) console.log(`      ${w}`);
  }
  for (const g of held) {
    console.log(`\nFOR A PERSON (not merged): ${g.problem}`);
    for (const c of g.cases) console.log(`    ${describe(c)}`);
  }
  // Same-looking suspect, nothing contradicting, but nothing corroborating either: a person decides.
  const grouped = new Map(groups.flatMap((g, gi) => g.cases.map((c) => [c.id, gi] as const)));
  const possible: string[] = [];
  for (let i = 0; i < store.cases.length; i++) {
    for (let j = i + 1; j < store.cases.length; j++) {
      const a = store.cases[i];
      const b = store.cases[j];
      const ga = grouped.get(a.id);
      if (ga !== undefined && ga === grouped.get(b.id)) continue;
      if (factsConflict(applyOverrides(a), applyOverrides(b))) continue;
      possible.push(`    ${describe(a)}\n    ${describe(b)}`);
    }
  }
  if (possible.length) {
    console.log(`\nPOSSIBLE DUPLICATES (same-looking suspect, nothing to confirm it; merge in the app if they are the same):`);
    for (const p of possible) console.log(`${p}\n`);
  }

  const removed = ok.reduce((n, g) => n + g.cases.length - 1, 0);
  console.log(`\n${ok.length} group(s) to merge (${removed} duplicate case(s) removed), ${held.length} group(s) left for a person.`);

  if (!values.apply) {
    console.log("Nothing changed. Re-run with --apply to merge.");
    return;
  }
  const result = await mutateStore((s) => {
    let merged = 0;
    for (const g of findGroups(s).filter((x) => !x.problem)) {
      const target = pickTarget(g.cases);
      const others = g.cases.filter((c) => c.id !== target.id);
      const ids = new Set(g.cases.flatMap((c) => c.item_ids));
      const before = evaluateCase(target).score;
      const rebuilt = rebuildCase(target, s.items.filter((i) => ids.has(i.id)));
      const drop = new Set(others.map((c) => c.id));
      s.cases = s.cases.filter((c) => !drop.has(c.id)).map((c) => (c.id === target.id ? rebuilt : c));
      const at = new Date().toISOString();
      s.audit_log.push({ at, actor: "system", action: "merge", case_id: target.id, detail: { merged_from: [...drop], rule: g.why, source: "merge-duplicates" } });
      const after = evaluateCase(rebuilt).score;
      if (before !== after) s.audit_log.push({ at, actor: "system", action: "score_change", case_id: target.id, detail: { before, after, reason: "merge" } });
      merged += drop.size;
    }
    return { merged, cases: s.cases.length };
  }, "live");
  console.log(`Merged: ${result.merged} duplicate case(s) folded in; ${result.cases} cases now.`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
