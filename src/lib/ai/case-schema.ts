// Zod schemas for the AI steps. CaseFactsSchema mirrors `CaseFacts` in ../types.ts exactly;
// the type checks at the bottom make `tsc` fail if the two drift apart.
// Kept free of constraints that JSON-schema structured outputs may not support (no min/max/length).
import { z } from "zod";
import type { CaseFacts, ExtractedEvidence, FactKey } from "../types";

const Tri = z.enum(["yes", "no", "unknown"]);

export const FACT_KEYS = [
  "suspects", "victims", "relationship", "crime_type", "crime_date", "city", "county", "state",
  "country_is_us", "investigating_agency", "agency_case_number", "court_case_number",
  "prosecuting_office", "status", "arrested", "charged", "charged_as_adult", "juvenile_court",
  "outcome", "sentence_text", "sentence_years", "sentence_is_life", "sentence_date",
  "suspect_interviewed", "interview_played_in_court", "interview_date", "invoked_counsel",
  "confessed_immediately", "turned_self_in", "arrested_at_scene", "standoff",
  "competency_or_insanity", "interpreter_or_non_english", "cover_story_type", "cover_story_text",
  "contradicting_evidence", "other_recordings", "motive", "family_involved",
  "codefendants_blamed_each_other", "child_victim", "mental_health", "spree_or_chase", "gore",
  "federal_case", "suspect_deceased", "murder_suicide",
] as const satisfies readonly FactKey[];

export const CaseFactsSchema = z.object({
  suspects: z.array(
    z.object({
      name: z.string(),
      age: z.number().nullable(),
      sex: z.enum(["female", "male", "unknown"]),
      role: z.enum(["primary", "codefendant"]),
    }),
  ),
  victims: z.array(
    z.object({
      name: z.string().nullable(),
      age: z.number().nullable(),
      survived: Tri,
    }),
  ),
  relationship: z.enum([
    "spouse", "partner", "ex_partner", "love_rival", "parent", "child",
    "other_family", "friend", "stranger", "other", "unknown",
  ]),
  crime_type: z.enum(["homicide", "attempted_murder", "murder_for_hire", "other", "unknown"]),
  crime_date: z.string().nullable(),
  city: z.string().nullable(),
  county: z.string().nullable(),
  state: z.string().nullable(),
  country_is_us: Tri,
  investigating_agency: z.string().nullable(),
  agency_case_number: z.string().nullable(),
  court_case_number: z.string().nullable(),
  prosecuting_office: z.string().nullable(),
  status: z.enum([
    "charged", "trial", "convicted", "sentenced", "appeal_pending", "acquitted_or_dismissed", "unknown",
  ]),
  arrested: Tri,
  charged: Tri,
  charged_as_adult: Tri,
  juvenile_court: Tri,
  outcome: z.string().nullable(),
  sentence_text: z.string().nullable(),
  sentence_years: z.number().nullable(),
  sentence_is_life: Tri,
  sentence_date: z.string().nullable(),
  suspect_interviewed: Tri,
  interview_played_in_court: Tri,
  interview_date: z.string().nullable(),
  invoked_counsel: Tri,
  confessed_immediately: Tri,
  turned_self_in: Tri,
  arrested_at_scene: Tri,
  standoff: Tri,
  competency_or_insanity: Tri,
  interpreter_or_non_english: Tri,
  cover_story_type: z.enum([
    "intruder", "missing_person", "accident", "self_defence", "alibi", "blamed_someone_else", "none", "unknown",
  ]),
  cover_story_text: z.string().nullable(),
  contradicting_evidence: z.array(
    z.enum([
      "surveillance_video", "doorbell_camera", "phone_location", "messages", "internet_searches",
      "victim_recording", "surviving_victim", "codefendant_statement", "forensic",
    ]),
  ),
  other_recordings: z.array(z.enum(["bodycam", "911_audio", "cctv", "jail_calls"])),
  motive: z.enum(["affair", "insurance_or_money", "jealousy", "custody", "argument", "robbery", "unknown"]),
  family_involved: z.string().nullable(),
  codefendants_blamed_each_other: Tri,
  child_victim: Tri,
  mental_health: Tri,
  spree_or_chase: Tri,
  gore: Tri,
  federal_case: Tri,
  suspect_deceased: Tri,
  murder_suicide: Tri,
});

export const EvidenceSchema = z.object({
  field: z.enum(FACT_KEYS),
  quote: z.string(),
  confidence: z.enum(["high", "medium", "low"]),
});

export const CaseExtractionSchema = CaseFactsSchema.extend({
  evidence: z.array(EvidenceSchema),
});
export type CaseExtraction = z.infer<typeof CaseExtractionSchema>;

export const RelevanceSchema = z.object({
  relevant: z.boolean(),
  reason: z.string(),
});

// ---- Compile-time checks: the schema and the TypeScript types must match exactly ----
type Exact<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const factsMatch: Exact<z.infer<typeof CaseFactsSchema>, CaseFacts> = true;
const evidenceMatch: Exact<z.infer<typeof EvidenceSchema>, ExtractedEvidence> = true;
const keysMatch: Exact<(typeof FACT_KEYS)[number], FactKey> = true;
void [factsMatch, evidenceMatch, keysMatch];
