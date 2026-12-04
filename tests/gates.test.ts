import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { runGates } from "../src/lib/pipeline/gates";
import type { CaseFacts, GateResult } from "../src/lib/types";
import { facts, suspect } from "./helpers";

function gate(id: number, f: CaseFacts): GateResult {
  const g = runGates(f).find((x) => x.id === id);
  assert.ok(g, `gate ${id} exists`);
  return g.result;
}

describe("gates", () => {
  it("returns all 7 gates; an empty record is unknown everywhere except adult status", () => {
    const gates = runGates(facts());
    assert.equal(gates.length, 7);
    assert.deepEqual(
      gates.map((g) => g.result),
      ["unknown", "unknown", "unknown", "pass", "unknown", "unknown", "unknown"],
    );
  });

  it("1. Crime", () => {
    assert.equal(gate(1, facts({ crime_type: "homicide", victims: [{ name: "Tom Doe", age: 40, survived: "no" }] })), "pass");
    assert.equal(gate(1, facts({ crime_type: "attempted_murder", victims: [{ name: "Tom Doe", age: 40, survived: "yes" }] })), "pass");
    // Murder-for-hire counts even when no one was hurt; the intended target is the victim.
    assert.equal(gate(1, facts({ crime_type: "murder_for_hire", victims: [{ name: "Tom Doe", age: 40, survived: "yes" }] })), "pass");
    assert.equal(gate(1, facts({ crime_type: "murder_for_hire" })), "unknown"); // target not named
    assert.equal(gate(1, facts({ crime_type: "other" })), "fail");
    assert.equal(gate(1, facts({ crime_type: "homicide" })), "unknown"); // no named victim
  });

  it("2. Suspect", () => {
    assert.equal(gate(2, facts({ suspects: [suspect()], arrested: "yes", charged: "yes" })), "pass");
    assert.equal(gate(2, facts({ suspects: [suspect()], arrested: "yes", status: "sentenced" })), "pass");
    assert.equal(gate(2, facts({ suspects: [suspect()], arrested: "no" })), "fail");
    assert.equal(gate(2, facts({ suspects: [suspect()], suspect_deceased: "yes" })), "fail");
    assert.equal(gate(2, facts({ murder_suicide: "yes" })), "fail");
    assert.equal(gate(2, facts({ suspects: [suspect()] })), "unknown");
  });

  it("3. Jurisdiction", () => {
    assert.equal(gate(3, facts({ state: "FL" })), "pass");
    assert.equal(gate(3, facts({ state: "FL", federal_case: "yes" })), "fail");
    assert.equal(gate(3, facts({ country_is_us: "no" })), "fail");
    assert.equal(gate(3, facts()), "unknown");
  });

  it("4. Adult status", () => {
    assert.equal(gate(4, facts({ suspects: [suspect({ age: 30 })] })), "pass");
    assert.equal(gate(4, facts({ suspects: [suspect({ age: 16 })], charged_as_adult: "yes" })), "pass");
    assert.equal(gate(4, facts({ juvenile_court: "yes" })), "fail");
    assert.equal(gate(4, facts({ suspects: [suspect({ age: 16 })] })), "unknown");
  });

  it("5. Interview", () => {
    assert.equal(gate(5, facts({ suspect_interviewed: "yes" })), "pass");
    assert.equal(gate(5, facts({ invoked_counsel: "yes" })), "fail");
    assert.equal(gate(5, facts({ suspect_interviewed: "no" })), "fail");
    assert.equal(gate(5, facts()), "unknown");
  });

  it("6. Outcome", () => {
    assert.equal(gate(6, facts({ status: "sentenced" })), "pass");
    assert.equal(gate(6, facts({ status: "charged" })), "pass"); // still pending is not a failure
    assert.equal(gate(6, facts({ status: "acquitted_or_dismissed" })), "fail");
    assert.equal(gate(6, facts()), "unknown");
  });

  it("7. Language", () => {
    assert.equal(gate(7, facts({ interpreter_or_non_english: "no" })), "pass");
    assert.equal(gate(7, facts({ interpreter_or_non_english: "yes" })), "fail");
    assert.equal(gate(7, facts()), "unknown");
  });
});
