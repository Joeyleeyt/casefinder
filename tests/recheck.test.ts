// Weekly re-check: which cases are searched, how items join their case, and the spec's
// acceptance test (a sentencing article moves a Watchlist case to Ready within one re-check).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { evaluateCase } from "../src/lib/pipeline/evaluate";
import { findHintedCase, newCaseFromItem } from "../src/lib/pipeline/merge";
import { collectRecheck, recheckQuery, recheckTargets } from "../src/lib/pipeline/recheck";
import { runPipeline, type Extractor, type PipelineInput } from "../src/lib/pipeline/run";
import { emptyStore } from "../src/lib/store";
import type { CaseFacts, CaseRecord, Item } from "../src/lib/types";
import { facts, suspect } from "./helpers";

const NOW = new Date("2026-12-07T06:00:00Z");

/** A case that fits the profile (female suspect, spouse, evidence contradicts her) with the given facts. */
function caseWith(id: string, over: Partial<CaseFacts> = {}, extra: Partial<CaseRecord> = {}): CaseRecord {
  const item: Item = {
    id: `itm-${id}`, url: `https://example.com/${id}`, title: "t", publisher: "p", published_at: "2026-06-01",
    source_type: "news", state: "FL", excerpt: "",
  };
  const f = facts({
    suspects: [suspect()], victims: [{ name: "John Doe", age: 40, survived: "no" }], relationship: "spouse",
    crime_type: "homicide", crime_date: "2026-05-20", state: "FL", country_is_us: "yes", arrested: "yes", charged: "yes",
    status: "charged", contradicting_evidence: ["phone_location"], suspect_interviewed: "yes", interpreter_or_non_english: "no",
    ...over,
  });
  return { ...newCaseFromItem(id, f, [], item), ...extra };
}

describe("re-check targets", () => {
  it("searches Watchlist cases only, oldest re-check first", () => {
    const store = {
      cases: [
        caseWith("case-a", {}, { rechecked_at: "2026-11-30T06:00:00Z" }),
        caseWith("case-b"), // never re-checked: first
        caseWith("case-ready", { status: "sentenced" }),
        caseWith("case-rejected", {}, { decision: "rejected", reject_reason: "x" }),
        caseWith("case-noname", { suspects: [] }),
      ],
    };
    assert.equal(evaluateCase(store.cases[0], NOW).list, "watchlist", "fixture is on the Watchlist");
    assert.equal(evaluateCase(store.cases[2], NOW).list, "ready");
    const t = recheckTargets(store, NOW);
    assert.deepEqual(t.map((x) => x.case_id), ["case-b", "case-a"]);
    assert.equal(t[0].query, '"Jane Doe" (sentenced OR guilty OR plea OR verdict) Florida');
    assert.equal(recheckQuery('Jo "JJ" Smith', "TX"), '"Jo JJ Smith" (sentenced OR guilty OR plea OR verdict) Texas');
  });

  it("uses one Serper search per case up to the cap, and tags each item with its case", async () => {
    const targets = recheckTargets({ cases: [caseWith("case-a"), caseWith("case-b"), caseWith("case-c")] }, NOW);
    const bodies: unknown[] = [];
    const fetchFn = async (_url: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ news: [{ title: "Jane Doe sentenced", link: `https://news.example/${bodies.length}`, date: "2 days ago", source: "Paper" }] }), { status: 200 });
    };
    const r = await collectRecheck(targets, { serperApiKey: "test", maxSerperCalls: 2, sinceDays: 31, fetchFn, now: NOW });
    assert.equal(r.serperCalls, 2);
    assert.deepEqual(r.searched, ["case-a", "case-b"]);
    assert.equal((bodies[0] as { tbs: string }).tbs, "qdr:m");
    assert.deepEqual(r.items.map((i) => [i.recheck_case_id, i.query_group, i.state]), [["case-a", "recheck", "FL"], ["case-b", "recheck", "FL"]]);
    assert.ok(r.notes.some((n) => n.includes("1 case(s) wait for the next re-check")));
  });
});

describe("re-check merging", () => {
  const target = caseWith("case-a");

  it("joins the hinted case when nothing contradicts it, even without a victim name or date", () => {
    assert.equal(findHintedCase([target], { suspects: [suspect({ name: "Jane M. Doe" })], state: "FL" }, "case-a")?.id, "case-a");
    assert.equal(findHintedCase([target], { suspects: [suspect()], crime_date: "2026-05" }, "case-a")?.id, "case-a", "partial date agrees");
  });

  it("keeps a same-name stranger apart (other state, other victim, other date, other name)", () => {
    assert.equal(findHintedCase([target], { suspects: [suspect()], state: "TX" }, "case-a"), null);
    assert.equal(findHintedCase([target], { suspects: [suspect()], victims: [{ name: "Robert Roe", age: 70, survived: "no" }] }, "case-a"), null);
    assert.equal(findHintedCase([target], { suspects: [suspect()], crime_date: "2019-01-02" }, "case-a"), null);
    assert.equal(findHintedCase([target], { suspects: [suspect({ name: "Mary Major" })] }, "case-a"), null);
    assert.equal(findHintedCase([target], { suspects: [suspect()] }, "case-missing"), null);
  });

  it("acceptance: a sentencing article moves the Watchlist case to Ready within one re-check", async () => {
    const store = emptyStore();
    store.cases.push(caseWith("case-a"));
    assert.equal(evaluateCase(store.cases[0], NOW).list, "watchlist");

    // The article names the suspect but not the victim, so only the re-check hint can match it.
    const text = "Jane Doe was sentenced Monday to life in prison for killing her husband.";
    const input: PipelineInput = {
      item: {
        id: "itm-sentenced", url: "https://news.example/jane-doe-sentenced", title: "Jane Doe sentenced", publisher: "Paper",
        published_at: "2026-12-05", source_type: "news", state: "FL", collector: "serper",
        found_by: recheckQuery("Jane Doe", "FL"), found_by_group: "recheck", recheck_case_id: "case-a",
      },
      text,
    };
    const extract: Extractor = async () => ({
      facts: { suspects: [suspect()], status: "sentenced", state: "FL", sentence_is_life: "yes" },
      evidence: [{ field: "status", quote: "Jane Doe was sentenced Monday to life in prison", confidence: "high" }],
    });
    const run = await runPipeline(store, [input], { relevance: async () => ({ relevant: true, reason: "sentencing" }), extract }, { mode: "live" });

    assert.equal(run.log[0].outcome, "merged");
    assert.equal(store.cases.length, 1, "no new case");
    const after = evaluateCase(store.cases[0], NOW);
    assert.equal(after.facts.status, "sentenced");
    assert.equal(after.list, "ready");
    assert.deepEqual(store.cases[0].status_history.map((s) => s.status), ["charged", "sentenced"]);
  });
});
