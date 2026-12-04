import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { normalizeForMatch, verifyQuotes } from "../src/lib/pipeline/verify-quotes";

const TEXT = `Prosecutors said Jane Doe “told detectives   an intruder
broke in,” but surveillance video showed no one entered. She was sentenced to life.`;

describe("verify-quotes", () => {
  it("normalizes curly quotes and whitespace", () => {
    assert.equal(normalizeForMatch("“told  detectives’\n x”"), `"told detectives' x"`);
    const r = verifyQuotes(
      { cover_story_type: "intruder" },
      [{ field: "cover_story_type", quote: '"told detectives an intruder broke in,"', confidence: "high" }],
      TEXT,
    );
    assert.deepEqual(r.problems, []);
    assert.equal(r.facts.cover_story_type, "intruder");
    assert.equal(r.evidence.length, 1);
  });

  it("resets a field whose quote is missing, and logs it", () => {
    const r = verifyQuotes(
      { cover_story_type: "intruder", cover_story_text: "Said an intruder broke in", motive: "affair" },
      [
        { field: "cover_story_type", quote: "claimed a masked man attacked them", confidence: "high" },
        { field: "motive", quote: "nowhere in the text", confidence: "low" },
      ],
      TEXT,
    );
    assert.equal(r.facts.cover_story_type, "unknown");
    assert.equal(r.facts.cover_story_text, null);
    assert.equal(r.facts.motive, "unknown");
    assert.equal(r.evidence.length, 0);
    assert.equal(r.problems.length, 4); // 2 quotes not found + 2 fields reset
  });

  it("leaves fields that need no quote, and unknown values, untouched", () => {
    const r = verifyQuotes({ state: "FL", status: "unknown" }, [], TEXT);
    assert.equal(r.facts.state, "FL");
    assert.equal(r.facts.status, "unknown");
    assert.deepEqual(r.problems, []);
  });
});
