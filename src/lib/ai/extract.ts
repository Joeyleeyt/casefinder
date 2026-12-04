// Extraction (Sonnet): fills CaseFacts plus a verbatim quote per filled field.
// The quotes are checked afterwards by pipeline/verify-quotes.ts; the URL is attached in code.
import { aiConfig } from "../config";
import type { Extractor } from "../pipeline/run";
import type { CaseFacts } from "../types";
import { AiSession } from "./client";
import { CaseExtractionSchema } from "./case-schema";
import { EXTRACT_SYSTEM, extractUser } from "./prompts";

export function makeExtractor(session: AiSession, cfg = aiConfig): Extractor {
  return async (item, text) => {
    const body = text.length > cfg.extract_max_chars ? text.slice(0, cfg.extract_max_chars) : text;
    const { evidence, ...facts } = await session.json(
      {
        step: "extract",
        model: cfg.models.extract,
        system: EXTRACT_SYSTEM,
        user: extractUser(item, body),
        effort: cfg.effort.extract,
        maxTokens: cfg.max_tokens.extract,
        item_id: item.id,
      },
      CaseExtractionSchema,
    );
    return { facts: tidyFacts(facts), evidence };
  };
}

const DATE = /^\d{4}(-\d{2}(-\d{2})?)?$/;

/** Light clean-up of model output: trims text, empty strings become null, bad dates/states become null. */
export function tidyFacts(f: CaseFacts): CaseFacts {
  const text = (s: string | null) => (s && s.trim() ? s.trim() : null);
  const date = (s: string | null) => (s && DATE.test(s.trim()) ? s.trim() : null);
  const state = f.state?.trim().toUpperCase() ?? null;
  return {
    ...f,
    suspects: f.suspects.filter((s) => s.name.trim()).map((s) => ({ ...s, name: s.name.trim() })),
    victims: f.victims.map((v) => ({ ...v, name: text(v.name) })),
    crime_date: date(f.crime_date),
    sentence_date: date(f.sentence_date),
    interview_date: date(f.interview_date),
    city: text(f.city),
    county: text(f.county),
    state: state && /^[A-Z]{2}$/.test(state) ? state : null,
    investigating_agency: text(f.investigating_agency),
    agency_case_number: text(f.agency_case_number),
    court_case_number: text(f.court_case_number),
    prosecuting_office: text(f.prosecuting_office),
    outcome: text(f.outcome),
    sentence_text: text(f.sentence_text),
    cover_story_text: text(f.cover_story_text),
    family_involved: text(f.family_involved),
  };
}
