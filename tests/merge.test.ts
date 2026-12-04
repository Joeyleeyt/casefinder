// Spec acceptance (Merging): known duplicates merge; no two different cases merge.
// The examples are shaped on real duplicates found in the live data on 2026-12-04.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { factsConflict, factsMatch, findMatchingCase, newCaseFromItem, rebuildCase, suspectNameRelation } from "../src/lib/pipeline/merge";
import { runPipeline, type Extractor, type PipelineInput } from "../src/lib/pipeline/run";
import { emptyStore } from "../src/lib/store";
import type { CaseFacts, Item, Victim } from "../src/lib/types";
import { facts, suspect } from "./helpers";

const victim = (name: string | null): Victim => ({ name, age: null, survived: "no" });
const f = (name: string, over: Partial<CaseFacts> = {}) => facts({ suspects: [suspect({ name })], ...over });
const near = { incoming: ["2026-11-20", "2026-11-20"] as [string, string], existing: ["2026-11-01", "2026-11-10"] as [string, string] };
const farApart = { incoming: ["2026-11-20", "2026-11-20"] as [string, string], existing: ["2024-01-01", "2024-02-01"] as [string, string] };

describe("suspect names", () => {
  it("treats middle names, accents, nicknames and a missing suffix as the same person", () => {
    assert.equal(suspectNameRelation("Isidra Hernandez", "Isidra Bautista Hernandez"), "similar");
    assert.equal(suspectNameRelation("Jason Watford", "Jason Leon Watford"), "similar");
    assert.equal(suspectNameRelation("José Pérez", "Jose Perez"), "exact");
    assert.equal(suspectNameRelation('Christopher "Gremlin" Nuccio', "Christopher Nuccio"), "exact");
    assert.equal(suspectNameRelation("Markies Conway Jr.", "Markies Conway"), "similar");
  });
  it("keeps Jr. and Sr., and different people, apart", () => {
    assert.equal(suspectNameRelation("Shane James Jr.", "Shane James Sr."), null);
    assert.equal(suspectNameRelation("Markies Conway", "Devin Brown"), null);
    assert.equal(suspectNameRelation("Ricardo Gonzalez", "Ricardo Glover"), null);
  });
});

describe("known duplicates merge", () => {
  const cases: [string, Partial<CaseFacts>, CaseFacts, typeof near | undefined][] = [
    ["middle name + longer victim name", f("Isidra Bautista Hernandez", { state: "FL", victims: [victim("Eugenio Sixto Sanchez Martinez")] }), f("Isidra Hernandez", { state: "FL", victims: [victim("Eugenio Martinez")], crime_date: "2026-11-07" }), undefined],
    ["one article has no state", f("Rodney Hinton Jr.", { state: null, victims: [victim("Larry Henderson")] }), f("Rodney Hinton Jr.", { state: "OH", victims: [victim("Larry Henderson")], crime_date: "2025-05-02" }), undefined],
    ["victim's first name only", f("Caleb Flynn", { state: "OH", victims: [victim("Ashley")], crime_date: "2026-02" }), f("Caleb Flynn", { state: "OH", victims: [victim("Ashley Flynn")], crime_date: "2026-02-16" }), undefined],
    ["month vs full crime date, no victim names", f("Aaron Croom", { state: "MD", crime_date: "2025-04" }), f("Aaron Croom", { state: "MD", victims: [victim("Carson Rollman")], crime_date: "2025-04-18" }), undefined],
    ["identical full name, nothing else, articles close in time", f("Matthew Lumpkins", { state: null }), f("Matthew Lumpkins", { state: "TX", victims: [victim("Betty Lumpkins")], crime_date: "2026-11-29" }), near],
  ];
  for (const [label, incoming, existing, dates] of cases) {
    it(label, () => assert.ok(factsMatch(incoming, existing, dates), label));
  }
});

describe("look-alike cases stay apart", () => {
  const cases: [string, Partial<CaseFacts>, CaseFacts, typeof near | undefined][] = [
    ["same name, other state", f("John Smith", { state: "TX", victims: [victim("Ann Lee")] }), f("John Smith", { state: "FL", victims: [victim("Ann Lee")] }), near],
    ["same name and state, other victim", f("John Smith", { state: "FL", victims: [victim("Ann Lee")] }), f("John Smith", { state: "FL", victims: [victim("Robert Roe")] }), near],
    ["same name and state, other crime date", f("John Smith", { state: "FL", crime_date: "2019-06" }), f("John Smith", { state: "FL", crime_date: "2025-03-01" }), near],
    ["Jr. killed Sr.", f("Shane James Jr.", { state: "TX" }), f("Shane James Sr.", { state: "TX" }), near],
    ["co-defendants sharing a victim", f("Devin Brown", { state: "TX", victims: [victim("Melvin Noble")], crime_date: "2020" }), f("Markies Conway", { state: "TX", victims: [victim("Melvin Noble")], crime_date: "2020-11-11" }), near],
    ["identical name but years apart, nothing to confirm", f("Matthew Lumpkins", { state: "TX" }), f("Matthew Lumpkins", { state: "TX" }), farApart],
    ["similar (not identical) name, nothing to confirm", f("Brandon-Louis Rodriguez Fornes", { state: "IN" }), f("Branden Louis Rodriguez Fornes", { state: null }), near],
    ["one-word name", f("Smith", { state: "TX" }), f("Smith", { state: "TX" }), near],
  ];
  for (const [label, incoming, existing, dates] of cases) {
    it(label, () => assert.equal(factsMatch(incoming, existing, dates), null, label));
  }

  it("reports why two cases conflict", () => {
    assert.match(factsConflict(f("John Smith", { state: "TX" }), f("John Smith", { state: "FL" }))!, /different states/);
    assert.equal(factsConflict(f("John Smith", { state: "TX" }), f("John A. Smith", { state: null })), null);
  });
});

describe("merging in the pipeline", () => {
  const item = (id: string, published_at: string): Item => ({
    id, url: `https://example.com/${id}`, title: id, publisher: "Paper", published_at, source_type: "news", state: "FL", excerpt: "",
  });

  it("prefers a corroborated case over an identical-name one", () => {
    const sameNameOnly = newCaseFromItem("case-name", f("Jane Doe", { state: "FL" }), [], item("itm-1", "2026-11-01"));
    const withVictim = newCaseFromItem("case-victim", f("Jane Doe", { state: "FL", victims: [victim("John Doe")] }), [], item("itm-2", "2026-11-01"));
    const m = findMatchingCase([sameNameOnly, withVictim], f("Jane Doe", { state: "FL", victims: [victim("John Doe")] }), "2026-11-05");
    assert.equal(m?.id, "case-victim");
  });

  it("an article with a middle name and no state joins the existing case", async () => {
    const store = emptyStore();
    store.cases.push(newCaseFromItem("case-a", f("Isidra Hernandez", { state: "FL", victims: [victim("Eugenio Martinez")], status: "charged" }), [], item("itm-old", "2026-11-08")));
    const input: PipelineInput = {
      item: { id: "itm-new", url: "https://example.com/new", title: "t", publisher: "Paper", published_at: "2026-11-12", source_type: "news", state: null, collector: "serper" },
      text: "Isidra Bautista Hernandez is accused of killing Eugenio Sixto Sanchez Martinez.",
    };
    const extract: Extractor = async () => ({
      facts: f("Isidra Bautista Hernandez", { state: null, victims: [victim("Eugenio Sixto Sanchez Martinez")] }),
      evidence: [],
    });
    const run = await runPipeline(store, [input], { relevance: async () => ({ relevant: true, reason: "" }), extract }, { mode: "live" });
    assert.equal(run.log[0].outcome, "merged");
    assert.equal(store.cases.length, 1);
    assert.deepEqual(store.cases[0].item_ids, ["itm-old", "itm-new"]);
  });

  it("rebuilding a case keeps its hook, re-check date and reviewer work", () => {
    const base = newCaseFromItem("case-a", f("Jane Doe", { state: "FL" }), [], item("itm-1", "2026-11-01"));
    base.hook = { text: "h", facts_key: "k", model: "m", at: "2026-11-02" };
    base.rechecked_at = "2026-11-30";
    base.notes = "keep me";
    const i1 = { ...item("itm-1", "2026-11-01"), extraction: { facts: f("Jane Doe", { state: "FL" }), evidence: [] } };
    const i2 = { ...item("itm-2", "2026-10-01"), extraction: { facts: f("Jane Doe", { state: "FL" }), evidence: [] } };
    const rebuilt = rebuildCase(base, [i1, i2]);
    assert.equal(rebuilt.hook?.text, "h");
    assert.equal(rebuilt.rechecked_at, "2026-11-30");
    assert.equal(rebuilt.notes, "keep me");
    assert.equal(rebuilt.created_at, "2026-10-01", "the earliest source");
  });
});
