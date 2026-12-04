import type { CaseFacts, FactKey } from "./types";

export function emptyFacts(): CaseFacts {
  return {
    suspects: [],
    victims: [],
    relationship: "unknown",
    crime_type: "unknown",
    crime_date: null,
    city: null,
    county: null,
    state: null,
    country_is_us: "unknown",
    investigating_agency: null,
    agency_case_number: null,
    court_case_number: null,
    prosecuting_office: null,
    status: "unknown",
    arrested: "unknown",
    charged: "unknown",
    charged_as_adult: "unknown",
    juvenile_court: "unknown",
    outcome: null,
    sentence_text: null,
    sentence_years: null,
    sentence_is_life: "unknown",
    sentence_date: null,
    suspect_interviewed: "unknown",
    interview_played_in_court: "unknown",
    interview_date: null,
    invoked_counsel: "unknown",
    confessed_immediately: "unknown",
    turned_self_in: "unknown",
    arrested_at_scene: "unknown",
    standoff: "unknown",
    competency_or_insanity: "unknown",
    interpreter_or_non_english: "unknown",
    cover_story_type: "unknown",
    cover_story_text: null,
    contradicting_evidence: [],
    other_recordings: [],
    motive: "unknown",
    family_involved: null,
    codefendants_blamed_each_other: "unknown",
    child_victim: "unknown",
    mental_health: "unknown",
    spree_or_chase: "unknown",
    gore: "unknown",
    federal_case: "unknown",
    suspect_deceased: "unknown",
    murder_suicide: "unknown",
  };
}

/** A value counts as "known" when it is not unknown / null / an empty list. */
export function isKnownValue(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (value === "unknown") return false;
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

export function emptyValue(field: FactKey): CaseFacts[FactKey] {
  return emptyFacts()[field];
}

/** Fields whose value must be backed by a verbatim quote, or it is reset to unknown. */
export const REQUIRES_QUOTE: FactKey[] = [
  "crime_type",
  "status",
  "relationship",
  "cover_story_type",
  "contradicting_evidence",
  "family_involved",
  "motive",
  "suspect_interviewed",
  "invoked_counsel",
  "confessed_immediately",
  "turned_self_in",
  "arrested_at_scene",
  "juvenile_court",
  "interview_played_in_court",
  "sentence_text",
];
