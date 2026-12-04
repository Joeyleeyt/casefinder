import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { scoringConfig, statesConfig, type ScoringConfig } from "../src/lib/config";
import { scoreCase } from "../src/lib/pipeline/score";
import type { CaseFacts } from "../src/lib/types";
import { facts, suspect } from "./helpers";

const record = { evidence: {}, youtube_coverage: [] };
const score = (f: CaseFacts, cfg: ScoringConfig = scoringConfig, states = statesConfig) =>
  scoreCase(f, record, cfg, states);

describe("score", () => {
  it("unknown fields score zero", () => {
    const r = score(facts());
    assert.equal(r.score, 0);
    assert.equal(r.signals.filter((s) => s.applied).length, 0);
    assert.equal(r.signals_known, 0);
  });

  it("reads weights from config, not code", () => {
    const f = facts({ suspects: [suspect({ sex: "female" })] });
    assert.equal(score(f).score, scoringConfig.positive.female_primary_suspect);
    const cfg = structuredClone(scoringConfig);
    cfg.positive.female_primary_suspect = 7;
    assert.equal(score(f, cfg).score, 7);
  });

  it("reads state points from states.json", () => {
    const states = structuredClone(statesConfig);
    states.points.OH = 3;
    assert.equal(score(facts({ state: "OH" }), scoringConfig, states).score, 3);
  });

  it("clamps the total to 0–100", () => {
    const cfg = structuredClone(scoringConfig);
    cfg.positive.female_primary_suspect = 250;
    assert.equal(score(facts({ suspects: [suspect({ sex: "female" })] }), cfg).score, 100);
    // Only penalties apply: the raw total is negative, the score is 0.
    const r = score(facts({ confessed_immediately: "yes", arrested_at_scene: "yes", gore: "yes" }));
    assert.ok(r.signals.filter((s) => s.applied).reduce((n, s) => n + s.points, 0) < 0);
    assert.equal(r.score, 0);
  });

  it("counts known signals separately from the score", () => {
    const r = score(facts({ relationship: "stranger", motive: "robbery" }));
    assert.equal(r.score, 0);
    assert.equal(r.signals_known, 2);
  });
});
