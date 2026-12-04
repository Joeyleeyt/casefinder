import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { filterAndSort, mergedInto, pageWindow, parseListQuery } from "../src/lib/data";
import { evaluateCase } from "../src/lib/pipeline/evaluate";
import { newCaseFromItem } from "../src/lib/pipeline/merge";
import type { AuditEntry, Item } from "../src/lib/types";
import { facts, suspect } from "./helpers";

describe("merged case links", () => {
  const merge = (into: string, from: string | string[]): AuditEntry => ({ at: "2026-12-04", actor: "system", action: "merge", case_id: into, detail: { merged_from: from } });

  it("follows the audit log to where a case went, through later merges", () => {
    const log = [merge("case-b", "case-a"), merge("case-c", ["case-b", "case-x"])];
    assert.equal(mergedInto(log, "case-a"), "case-c");
    assert.equal(mergedInto(log, "case-x"), "case-c");
    assert.equal(mergedInto(log, "case-c"), null);
    assert.equal(mergedInto(log, "case-unknown"), null);
  });
  it("does not loop on a merge cycle", () => {
    assert.equal(mergedInto([merge("case-b", "case-a"), merge("case-a", "case-b")], "case-a"), "case-b");
  });
});

describe("list sorting", () => {
  const item = (id: string): Item => ({ id, url: `https://e.x/${id}`, title: id, publisher: "p", published_at: "2026-11-01", source_type: "news", state: "FL", excerpt: "" });
  const mk = (id: string, name: string, agency: string) =>
    evaluateCase(newCaseFromItem(id, facts({ suspects: [suspect({ name })], state: "FL", investigating_agency: agency }), [], item(`itm-${id}`)));
  const cases = [mk("c1", "Zed Able", "Miami PD"), mk("c2", "Amy Brown", "Tampa PD"), mk("c3", "Mo Cruz", "Apopka PD")];
  const list = cases[0].list;

  it("sorts by suspect name (Case) and by agency", () => {
    assert.deepEqual(filterAndSort(cases, list, parseListQuery({ sort: "case", dir: "asc" })).map((c) => c.record.id), ["c2", "c3", "c1"]);
    assert.deepEqual(filterAndSort(cases, list, parseListQuery({ sort: "agency", dir: "asc" })).map((c) => c.record.id), ["c3", "c1", "c2"]);
    assert.equal(parseListQuery({ sort: "nonsense" }).sort, "score");
  });
});

describe("pagination", () => {
  it("shows first, last and two pages either side, with gaps", () => {
    assert.deepEqual(pageWindow(7, 15), [1, null, 5, 6, 7, 8, 9, null, 15]);
    assert.deepEqual(pageWindow(1, 15), [1, 2, 3, null, 15]);
    assert.deepEqual(pageWindow(15, 15), [1, null, 13, 14, 15]);
    assert.deepEqual(pageWindow(2, 2), [1, 2]);
    assert.deepEqual(pageWindow(4, 7), [1, 2, 3, 4, 5, 6, 7]);
  });
});
