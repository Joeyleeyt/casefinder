// Checklist 5.2, 5.4, 5.5: rules checks on the live store: Supabase or .data/live.json (read only).
//
// Usage:  npm run check-rules
//   5.2  no excerpt over 220 characters, no stored string long enough to be article text
//   5.4  juvenile-court and acquitted cases: no names, titles, excerpts or readable links stored;
//        acquitted cases exist only as blocking keys
//   5.5  every extraction, score change, run and manual edit has an audit-log entry
// Exit code 1 when any check fails.
import { REDACTED_URL_PREFIX, urlHash } from "../src/lib/collect/url";
import { mentionsJuvenile } from "../src/lib/pipeline/run";
import { readStore } from "../src/lib/store";

const MAX_EXCERPT = 220;
/** Longer than any quote or field value should be; anything this long may be article text. */
const MAX_STRING = 600;

async function main() {
  const store = await readStore("live");
  const fails: string[] = [];
  const info: string[] = [];
  const check = (section: string, ok: boolean, msg: string) => {
    console.log(`  ${ok ? "PASS" : "FAIL"}  ${msg}`);
    if (!ok) fails.push(`${section}: ${msg}`);
  };

  // ---- 5.2 No full article text ----
  console.log("5.2 No full article text stored");
  const longExcerpts = store.items.filter((i) => i.excerpt.length > MAX_EXCERPT);
  check("5.2", longExcerpts.length === 0, `${store.items.length} excerpts, all ≤ ${MAX_EXCERPT} characters${longExcerpts.length ? ` (over: ${longExcerpts.map((i) => i.id).join(", ")})` : ""}`);
  const long: { path: string; len: number }[] = [];
  let longestQuote = 0;
  const walk = (v: unknown, path: string) => {
    if (typeof v === "string") {
      if (v.length > MAX_STRING) long.push({ path, len: v.length });
      if (/\.quote$/.test(path)) longestQuote = Math.max(longestQuote, v.length);
    } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`));
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`);
  };
  walk(store, "store");
  check("5.2", long.length === 0, `no stored text field over ${MAX_STRING} characters${long.length ? `: ${long.slice(0, 5).map((l) => `${l.path} (${l.len})`).join("; ")}` : ""}`);
  info.push(`longest stored quote: ${longestQuote} characters`);

  // ---- 5.4 Juvenile and acquitted ----
  console.log("\n5.4 Juvenile and acquitted rules");
  const juvenileItems = store.items.filter((i) => i.title.startsWith("Juvenile case"));
  const acquittedItems = store.items.filter((i) => i.title.startsWith("Acquitted case"));
  const redactedOk = (i: (typeof store.items)[number]) => i.url.startsWith(REDACTED_URL_PREFIX) && !i.extraction && i.excerpt.startsWith("[Removed");
  check("5.4", juvenileItems.every(redactedOk), `${juvenileItems.length} juvenile item(s): no title, excerpt, extraction or readable link`);
  check("5.4", acquittedItems.every(redactedOk), `${acquittedItems.length} acquitted item(s): no title, excerpt, extraction or readable link`);
  const unredactedJuvenile = store.items.filter((i) => !i.title.startsWith("Juvenile case") && mentionsJuvenile(i));
  check("5.4", unredactedJuvenile.length === 0, `no other stored item title or excerpt mentions a juvenile${unredactedJuvenile.length ? `: ${unredactedJuvenile.map((i) => i.id).join(", ")}` : ""}`);
  const juvenileCases = store.cases.filter((c) => c.facts.juvenile_court === "yes" || c.overrides.juvenile_court?.value === "yes");
  check("5.4", juvenileCases.length === 0, `no case is a juvenile-court case${juvenileCases.length ? `: ${juvenileCases.map((c) => c.id).join(", ")}` : ""}`);
  const acquittedCases = store.cases.filter((c) => c.facts.status === "acquitted_or_dismissed" || c.overrides.status?.value === "acquitted_or_dismissed");
  check("5.4", acquittedCases.length === 0, `no case is stored as acquitted or dismissed${acquittedCases.length ? `: ${acquittedCases.map((c) => c.id).join(", ")}` : ""}`);
  const badKeys = store.blocked_keys.filter((b) => Object.keys(b).some((k) => !["key", "state", "reason", "created_at"].includes(k)) || !/^[0-9a-f]{16}$/.test(b.key));
  check("5.4", badKeys.length === 0, `${store.blocked_keys.length} blocking key(s) hold only a hash, state, reason and date`);
  const removedIds = new Set([...juvenileItems, ...acquittedItems].map((i) => i.id));
  const logLeaks = store.runs.flatMap((r) =>
    r.log.filter((e) => removedIds.has(e.item_id) && !/\(removed\)|\(title removed\)/.test(e.title)).map((e) => `${r.id}/${e.item_id}`),
  );
  check("5.4", logLeaks.length === 0, `run logs show no title for those items${logLeaks.length ? `: ${logLeaks.join(", ")}` : ""}`);
  const redactedHashes = new Set(store.items.filter((i) => i.url.startsWith(REDACTED_URL_PREFIX)).map((i) => i.url.slice(REDACTED_URL_PREFIX.length)));
  const dupLeaks = store.runs.flatMap((r) =>
    (r.collect?.duplicates ?? [])
      .filter((d) => !d.url.startsWith(REDACTED_URL_PREFIX))
      .filter((d) => mentionsJuvenile({ title: d.title, excerpt: "" }) || d.duplicate_of.startsWith(REDACTED_URL_PREFIX) || redactedHashes.has(urlHash(d.duplicate_of)))
      .map((d) => `${r.id}: ${d.url}`),
  );
  check("5.4", dupLeaks.length === 0, `run duplicate lists hold no juvenile or acquitted headline${dupLeaks.length ? `: ${dupLeaks.slice(0, 5).join("; ")}` : ""}`);
  const auditLeaks = store.audit_log.filter((a) => removedIds.has(String(a.detail?.item_id ?? "")));
  check("5.4", auditLeaks.length === 0, `audit log has no entries for those items`);
  const minors = store.cases.filter((c) => c.facts.suspects.some((s) => s.age !== null && s.age < 18));
  if (minors.length) info.push(`${minors.length} case(s) with a suspect under 18 (allowed only when charged as an adult): ${minors.map((c) => `${c.id} (charged_as_adult ${c.facts.charged_as_adult}, juvenile_court ${c.facts.juvenile_court})`).join("; ")}`);

  // ---- 5.5 Audit log ----
  console.log("\n5.5 Audit log");
  const audits = (action: string) => store.audit_log.filter((a) => a.action === action);
  const extractionKeys = new Set(audits("extraction").map((a) => `${a.case_id}|${a.detail.item_id}`));
  const scoreKeys = new Set(audits("score_change").map((a) => `${a.case_id}|${a.detail.item_id}`));
  const runIds = new Set(audits("pipeline_run").map((a) => a.detail.run_id));
  const liveRuns = store.runs.filter((r) => r.mode === "live");
  const caseEntries = liveRuns.flatMap((r) => r.log.filter((e) => (e.outcome === "new_case" || e.outcome === "merged") && e.case_id));
  const noExtraction = caseEntries.filter((e) => !extractionKeys.has(`${e.case_id}|${e.item_id}`));
  check("5.5", noExtraction.length === 0, `${caseEntries.length} extraction(s) that created or updated a case each have an "extraction" entry${noExtraction.length ? `; missing: ${noExtraction.slice(0, 5).map((e) => e.item_id).join(", ")}` : ""}`);
  const newCases = caseEntries.filter((e) => e.outcome === "new_case");
  const noScore = newCases.filter((e) => !scoreKeys.has(`${e.case_id}|${e.item_id}`));
  check("5.5", noScore.length === 0, `${newCases.length} new case(s) each have a "score_change" entry (merges log one when the score moves)`);
  const noRun = liveRuns.filter((r) => !runIds.has(r.id));
  check("5.5", noRun.length === 0, `${liveRuns.length} live run(s) each have a "pipeline_run" entry`);
  const edits = store.cases.flatMap((c) => Object.keys(c.overrides).map((f) => ({ c, f })));
  const editKeys = new Set(audits("edit_field").map((a) => `${a.case_id}|${a.detail.field}`));
  const noEdit = edits.filter(({ c, f }) => !editKeys.has(`${c.id}|${f}`));
  check("5.5", noEdit.length === 0, `${edits.length} manual field edit(s) each have an "edit_field" entry`);
  const decided = store.cases.filter((c) => c.decision);
  const decisionKeys = new Set(store.audit_log.filter((a) => a.action === "approve" || a.action === "reject").map((a) => a.case_id));
  check("5.5", decided.every((c) => decisionKeys.has(c.id)), `${decided.length} approve/reject decision(s) each have an entry`);

  for (const i of info) console.log(`\n  note: ${i}`);
  console.log(`\n${fails.length ? `${fails.length} check(s) failed.` : "All checks passed."}`);
  process.exitCode = fails.length ? 1 : 0;
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
