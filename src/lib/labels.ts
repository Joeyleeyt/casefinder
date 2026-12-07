// Plain-language labels for the UI, and the list of fields a reviewer can edit.
import { scoringConfig } from "./config";
import type { Bucket, CaseFacts, FactKey, ListName, Status } from "./types";

export const LIST_TITLES: Record<ListName, { title: string; blurb: string }> = {
  ready: {
    title: "Ready",
    blurb: "Sentenced cases that fit the profile. These files can be requested now.",
  },
  watchlist: {
    title: "Watchlist",
    blurb: "Open cases that fit the profile. They are re-checked every 2 weeks until sentenced.",
  },
  archive: {
    title: "Archive",
    blurb: `Cases that failed a gate, scored under ${scoringConfig.thresholds.review}, or were rejected.`,
  },
};

export const STATUS_LABEL: Record<Status, string> = {
  charged: "Charged",
  trial: "Trial",
  convicted: "Convicted, awaiting sentence",
  sentenced: "Sentenced",
  appeal_pending: "Sentenced, appeal pending",
  acquitted_or_dismissed: "Acquitted / dismissed",
  unknown: "Status unknown",
};

/** People who have not been convicted are always shown as "Accused". */
export function isAccused(status: Status): boolean {
  return status === "charged" || status === "trial" || status === "unknown";
}

export const BUCKET_LABEL: Record<Bucket, string> = {
  shortlist: "Shortlist",
  review: "Review",
  archive: "Archive",
};

export function humanize(value: unknown): string {
  if (value === null || value === undefined || value === "") return "Unknown";
  if (Array.isArray(value)) return value.length ? value.map(humanize).join(", ") : "None reported";
  if (value === "yes") return "Yes";
  if (value === "no") return "No";
  if (value === "unknown") return "Unknown";
  if (typeof value === "string") {
    const s = value.replace(/_/g, " ");
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  return String(value);
}

type FieldKind =
  | { kind: "tri" }
  | { kind: "enum"; options: string[] }
  | { kind: "text" }
  | { kind: "number" };

export type FieldDef = { field: FactKey; label: string } & FieldKind;

const TRI = { kind: "tri" } as const;

export const EDITABLE_FIELDS: Partial<Record<FactKey, FieldDef>> = {
  relationship: {
    field: "relationship", label: "Relationship", kind: "enum",
    options: ["spouse", "partner", "ex_partner", "love_rival", "parent", "child", "other_family", "friend", "stranger", "other", "unknown"],
  },
  cover_story_type: {
    field: "cover_story_type", label: "Cover story", kind: "enum",
    options: ["intruder", "missing_person", "accident", "self_defence", "alibi", "blamed_someone_else", "none", "unknown"],
  },
  cover_story_text: { field: "cover_story_text", label: "What they told police", kind: "text" },
  motive: {
    field: "motive", label: "Motive", kind: "enum",
    options: ["affair", "insurance_or_money", "jealousy", "custody", "argument", "robbery", "unknown"],
  },
  family_involved: { field: "family_involved", label: "Family involved", kind: "text" },
  status: {
    field: "status", label: "Status", kind: "enum",
    options: ["charged", "trial", "convicted", "sentenced", "appeal_pending", "acquitted_or_dismissed", "unknown"],
  },
  suspect_interviewed: { field: "suspect_interviewed", label: "Suspect interviewed", ...TRI },
  confessed_immediately: { field: "confessed_immediately", label: "Confessed right away", ...TRI },
  invoked_counsel: { field: "invoked_counsel", label: "Asked for a lawyer", ...TRI },
  interview_played_in_court: { field: "interview_played_in_court", label: "Interview played in court", ...TRI },
  interpreter_or_non_english: { field: "interpreter_or_non_english", label: "Interpreter / not English", ...TRI },
  arrested_at_scene: { field: "arrested_at_scene", label: "Arrested at the scene", ...TRI },
  sentence_text: { field: "sentence_text", label: "Sentence", kind: "text" },
  sentence_years: { field: "sentence_years", label: "Sentence (years)", kind: "number" },
  sentence_is_life: { field: "sentence_is_life", label: "Life sentence", ...TRI },
  investigating_agency: { field: "investigating_agency", label: "Investigating agency", kind: "text" },
  agency_case_number: { field: "agency_case_number", label: "Agency case number", kind: "text" },
  court_case_number: { field: "court_case_number", label: "Court case number", kind: "text" },
  prosecuting_office: { field: "prosecuting_office", label: "Prosecuting office", kind: "text" },
};

/** Validates and converts a raw form value for an editable field. Throws on bad input. */
export function parseFieldValue(def: FieldDef, raw: string): CaseFacts[FactKey] {
  const v = raw.trim();
  switch (def.kind) {
    case "tri":
      if (!["yes", "no", "unknown"].includes(v)) throw new Error("Pick yes, no or unknown");
      return v as CaseFacts[FactKey];
    case "enum":
      if (!def.options.includes(v)) throw new Error("Pick one of the options");
      return v as CaseFacts[FactKey];
    case "number": {
      if (v === "") return null;
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0) throw new Error("Enter a number");
      return n;
    }
    case "text":
      return v === "" ? null : v;
  }
}
