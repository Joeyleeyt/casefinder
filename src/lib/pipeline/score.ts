// Stage 8: first-pass score. Every number comes from config/scoring.json and config/states.json.
// Unknown fields score zero. Pure function: no I/O.
import type { ScoringConfig, StatesConfig } from "../config";
import { primarySuspect } from "./merge";
import type { CaseFacts, CaseRecord, EvidenceKind, FactKey, FieldEvidence, Signal } from "../types";

const DIGITAL: EvidenceKind[] = [
  "phone_location",
  "messages",
  "internet_searches",
  "surveillance_video",
  "doorbell_camera",
];

export const LABELS: Record<string, string> = {
  cover_story: "Cover story",
  contradicting_evidence: "Evidence contradicts the story",
  female_primary_suspect: "Female suspect",
  partner_or_love_rival: "Partner or love-rival case",
  family_involved: "Family involved in the interview",
  digital_trail: "Digital trail",
  affair_or_money_motive: "Affair or money motive",
  severe_sentence: "Severe sentence",
  state: "State",
  immediate_confession: "Confessed right away",
  caught_at_scene: "Caught at the scene",
  child_victim: "Child victim",
  spree_or_chase: "Spree or chase case",
  very_old_victim: "Very old victim",
  child_kills_parent: "Child kills parent",
  gore: "Gore is the main feature",
  already_covered: "Already covered on YouTube",
  interview_played_in_court: "Interview played in court (test bonus)",
  codefendants_blamed_each_other: "Co-defendants blamed each other (test bonus)",
};

export interface ScoreResult {
  signals: Signal[];
  score: number;
  signals_known: number;
  signals_total: number;
}

export function scoreCase(
  f: CaseFacts,
  record: Pick<CaseRecord, "evidence" | "youtube_coverage">,
  cfg: ScoringConfig,
  states: StatesConfig,
): ScoreResult {
  const ev = (field: FactKey): FieldEvidence | undefined => record.evidence[field]?.[0];
  const P = cfg.positive;
  const N = cfg.penalties;
  const prm = cfg.params;
  const suspect = primarySuspect(f);
  const signals: Signal[] = [];

  const pos = (
    key: keyof typeof P | "state",
    points: number,
    applied: boolean,
    known: boolean,
    why: string,
    evidence?: FieldEvidence,
  ) => signals.push({ key, label: LABELS[key], points, applied, known, why, evidence, kind: "positive" });

  const pen = (key: keyof typeof N, applied: boolean, why: string, evidence?: FieldEvidence) => {
    if (applied)
      signals.push({ key, label: LABELS[key], points: N[key], applied, known: true, why, evidence, kind: "penalty" });
  };

  // ---- Positive signals ----
  const hasCover = f.cover_story_type !== "none" && f.cover_story_type !== "unknown";
  pos(
    "cover_story",
    P.cover_story,
    hasCover && f.confessed_immediately === "no",
    f.cover_story_type !== "unknown" && f.confessed_immediately !== "unknown",
    hasCover ? (f.cover_story_text ?? f.cover_story_type.replace(/_/g, " ")) : "No cover story reported",
    ev("cover_story_type"),
  );
  pos(
    "contradicting_evidence",
    P.contradicting_evidence,
    f.contradicting_evidence.length > 0,
    f.contradicting_evidence.length > 0,
    f.contradicting_evidence.map((e) => e.replace(/_/g, " ")).join(", ") || "None reported",
    ev("contradicting_evidence"),
  );
  pos(
    "female_primary_suspect",
    P.female_primary_suspect,
    suspect?.sex === "female",
    !!suspect && suspect.sex !== "unknown",
    suspect ? `Primary suspect is ${suspect.sex}` : "No suspect",
  );
  pos(
    "partner_or_love_rival",
    P.partner_or_love_rival,
    ["spouse", "partner", "ex_partner", "love_rival"].includes(f.relationship),
    f.relationship !== "unknown",
    `Relationship: ${f.relationship.replace(/_/g, " ")}`,
    ev("relationship"),
  );
  pos(
    "family_involved",
    P.family_involved,
    !!f.family_involved,
    !!f.family_involved,
    f.family_involved ?? "Not reported",
    ev("family_involved"),
  );
  const digital = f.contradicting_evidence.filter((e) => DIGITAL.includes(e));
  pos(
    "digital_trail",
    P.digital_trail,
    digital.length > 0,
    f.contradicting_evidence.length > 0,
    digital.map((e) => e.replace(/_/g, " ")).join(", ") || "No phone, message, search or camera evidence",
    ev("contradicting_evidence"),
  );
  pos(
    "affair_or_money_motive",
    P.affair_or_money_motive,
    f.motive === "affair" || f.motive === "insurance_or_money",
    f.motive !== "unknown",
    `Motive: ${f.motive.replace(/_/g, " ")}`,
    ev("motive"),
  );
  const severe =
    f.sentence_is_life === "yes" ||
    (f.sentence_years != null && f.sentence_years >= prm.severe_sentence_min_years);
  pos(
    "severe_sentence",
    P.severe_sentence,
    severe,
    f.sentence_is_life !== "unknown" || f.sentence_years != null,
    f.sentence_text ?? "No sentence yet",
    ev("sentence_text"),
  );
  const statePoints = f.state ? (states.points[f.state] ?? 0) : 0;
  pos("state", statePoints, statePoints > 0, !!f.state, f.state ? `${f.state}: ${statePoints} pts` : "State unknown");

  // ---- Penalties ----
  pen(
    "immediate_confession",
    f.confessed_immediately === "yes" || f.turned_self_in === "yes",
    "Confessed or turned themselves in",
    ev("confessed_immediately") ?? ev("turned_self_in"),
  );
  pen(
    "caught_at_scene",
    f.arrested_at_scene === "yes" || f.standoff === "yes" || f.competency_or_insanity === "yes",
    "Arrested at the scene, standoff, or competency/insanity proceedings",
    ev("arrested_at_scene"),
  );
  const childVictim =
    f.child_victim === "yes" ||
    f.victims.some((v) => v.age != null && v.age <= prm.child_victim_max_age);
  pen("child_victim", childVictim, `Victim aged ${prm.child_victim_max_age} or under`);
  pen("spree_or_chase", f.spree_or_chase === "yes", "Spree, serial or chase case");
  pen(
    "very_old_victim",
    f.victims.some((v) => v.age != null && v.age >= prm.very_old_victim_min_age),
    `Victim aged ${prm.very_old_victim_min_age} or over`,
  );
  pen(
    "child_kills_parent",
    f.relationship === "child" && !f.victims.some((v) => v.survived === "yes"),
    "Suspect is the victim's child",
    ev("relationship"),
  );
  pen("gore", f.gore === "yes", "Gore is the main feature");
  const topVideo = (record.youtube_coverage ?? []).reduce(
    (max, v) => (v.views > max ? v.views : max),
    0,
  );
  pen(
    "already_covered",
    topVideo > prm.already_covered_min_views,
    `A YouTube video on this case has ${topVideo.toLocaleString("en-US")} views`,
  );

  // ---- Experimental bonuses (off by default) ----
  const exp = cfg.experimental;
  if (exp.interview_played_in_court.enabled && f.interview_played_in_court === "yes")
    signals.push({
      key: "interview_played_in_court", label: LABELS.interview_played_in_court,
      points: exp.interview_played_in_court.points, applied: true, known: true,
      why: "Recorded interview was played in court", evidence: ev("interview_played_in_court"), kind: "experimental",
    });
  if (exp.codefendants_blamed_each_other.enabled && f.codefendants_blamed_each_other === "yes")
    signals.push({
      key: "codefendants_blamed_each_other", label: LABELS.codefendants_blamed_each_other,
      points: exp.codefendants_blamed_each_other.points, applied: true, known: true,
      why: "Co-defendants blamed each other", kind: "experimental",
    });

  const raw = signals.filter((s) => s.applied).reduce((sum, s) => sum + s.points, 0);
  const positives = signals.filter((s) => s.kind === "positive");
  return {
    signals,
    score: Math.max(0, Math.min(100, raw)),
    signals_known: positives.filter((s) => s.known).length,
    signals_total: positives.length,
  };
}
