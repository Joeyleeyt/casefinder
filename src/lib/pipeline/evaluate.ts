// Applies manual overrides, then gates → score → bucket → route.
// Runs on every read, so editing /config/*.json re-scores every case with no code change.
import { scoringConfig, statesConfig, type ScoringConfig, type StatesConfig } from "../config";
import { runGates } from "./gates";
import { hookFactsKey, makeHook } from "./hook";
import { primarySuspect } from "./merge";
import { scoreCase } from "./score";
import type { Bucket, CaseFacts, CaseRecord, EvaluatedCase, ListName } from "../types";

export function applyOverrides(record: CaseRecord): CaseFacts {
  const facts = structuredClone(record.facts);
  for (const [field, ov] of Object.entries(record.overrides)) {
    if (ov) (facts as unknown as Record<string, unknown>)[field] = ov.value;
  }
  return facts;
}

export function bucketFor(score: number, cfg: ScoringConfig): Bucket {
  if (score >= cfg.thresholds.shortlist) return "shortlist";
  if (score >= cfg.thresholds.review) return "review";
  return "archive";
}

function yearsAgo(dateIso: string, now: Date): number {
  return (now.getTime() - new Date(dateIso).getTime()) / (365.25 * 24 * 3600 * 1000);
}

export function evaluateCase(
  record: CaseRecord,
  now: Date = new Date(),
  cfg: ScoringConfig = scoringConfig,
  states: StatesConfig = statesConfig,
): EvaluatedCase {
  const facts = applyOverrides(record);
  const gates = runGates(facts);
  const { signals, score, signals_known, signals_total } = scoreCase(facts, record, cfg, states);
  const bucket = bucketFor(score, cfg);

  // Date rules: flag and sort lower, never delete.
  const date_flags: string[] = [];
  if (facts.interview_date) {
    const y = new Date(facts.interview_date).getFullYear();
    if (y <= cfg.date_rules.interview_after_year)
      date_flags.push(`Interview in ${y}: recording may not exist or may be poor`);
  }
  if (facts.sentence_date && yearsAgo(facts.sentence_date, now) > cfg.date_rules.sentenced_within_years) {
    date_flags.push(
      `Sentenced in ${new Date(facts.sentence_date).getFullYear()}: file may be archived or destroyed`,
    );
  }

  const failed = gates.find((g) => g.result === "fail");
  let list: ListName;
  let archived_why: string | null = null;
  if (record.decision === "rejected") {
    list = "archive";
    archived_why = `Rejected: ${record.reject_reason ?? "no reason"}`;
  } else if (failed) {
    list = "archive";
    archived_why = `Failed gate: ${failed.name} (${failed.detail})`;
  } else if (bucket === "archive") {
    list = "archive";
    archived_why = `Low score (${score})`;
  } else if (facts.status === "sentenced" || facts.status === "appeal_pending") {
    list = "ready";
  } else {
    list = "watchlist";
  }

  const badges: string[] = [];
  if (facts.status === "appeal_pending") badges.push("Appeal pending: agency may withhold file");

  return {
    record,
    facts,
    gates,
    signals,
    score,
    signals_known,
    signals_total,
    bucket,
    list,
    archived_why,
    to_verify: gates.filter((g) => g.result === "unknown" && g.verify).map((g) => g.verify!),
    date_flags,
    badges,
    hook: record.hook && record.hook.facts_key === hookFactsKey(facts) ? record.hook.text : makeHook(facts),
    primary_suspect: primarySuspect(facts),
  };
}
