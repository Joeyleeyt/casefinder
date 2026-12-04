// Stage 5: every quote must appear verbatim in the source text. Fields that need a quote
// and do not have a verified one are reset to unknown. Problems are returned for the run log.
import { REQUIRES_QUOTE, emptyValue, isKnownValue } from "../facts";
import type { CaseFacts, ExtractedEvidence, FactKey } from "../types";

export function normalizeForMatch(s: string): string {
  return s
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function verifyQuotes(
  facts: Partial<CaseFacts>,
  evidence: ExtractedEvidence[],
  sourceText: string,
): { facts: Partial<CaseFacts>; evidence: ExtractedEvidence[]; problems: string[] } {
  const haystack = normalizeForMatch(sourceText);
  const problems: string[] = [];
  const verified: ExtractedEvidence[] = [];

  for (const ev of evidence) {
    if (haystack.includes(normalizeForMatch(ev.quote))) {
      verified.push(ev);
    } else {
      problems.push(`Quote for "${ev.field}" not found in source: "${ev.quote}"`);
    }
  }

  const out: Partial<CaseFacts> = { ...facts };
  for (const field of REQUIRES_QUOTE) {
    if (!(field in out) || !isKnownValue(out[field])) continue;
    if (!verified.some((ev) => ev.field === field)) {
      problems.push(`"${field}" had no verified quote, so it was set back to unknown`);
      resetField(out, field);
    }
  }
  return { facts: out, evidence: verified, problems };
}

function resetField(facts: Partial<CaseFacts>, field: FactKey) {
  (facts as Record<string, unknown>)[field] = emptyValue(field);
  if (field === "cover_story_type") facts.cover_story_text = null;
  if (field === "sentence_text") {
    facts.sentence_years = null;
    facts.sentence_is_life = "unknown";
  }
}
