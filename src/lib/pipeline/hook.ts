// Stage 9: the one-line hook "[Role] has no idea [what police know]".
// Template version. The live pipeline asks Claude Haiku 5.5 (src/lib/ai/hook.ts) and stores the
// result on the case; this template is the fallback, and is used whenever the facts change.
import { createHash } from "node:crypto";
import { primarySuspect } from "./merge";
import type { CaseFacts, CoverStoryType, EvidenceKind } from "../types";

export function role(f: CaseFacts): string {
  const sex = primarySuspect(f)?.sex;
  const by = (female: string, male: string, other: string) =>
    sex === "female" ? female : sex === "male" ? male : other;
  switch (f.relationship) {
    case "spouse": return by("wife", "husband", "spouse");
    case "partner": return by("girlfriend", "boyfriend", "partner");
    case "ex_partner": return by("ex-girlfriend", "ex-boyfriend", "ex-partner");
    case "love_rival": return "jealous rival";
    case "child": return by("daughter", "son", "child");
    case "parent": return by("mother", "father", "parent");
    case "friend": return "friend";
    case "stranger": return "stranger";
    default: return "suspect";
  }
}

const COVER: Partial<Record<CoverStoryType, string>> = {
  intruder: "who blamed a masked intruder",
  missing_person: "who reported the victim missing",
  accident: "who called it an accident",
  self_defence: "who claimed self-defence",
  alibi: "with the perfect alibi",
  blamed_someone_else: "who pointed at someone else",
};

const KNOWS: Record<EvidenceKind, string> = {
  doorbell_camera: "a doorbell camera saw everything",
  surveillance_video: "a surveillance camera caught it",
  phone_location: "the phone records put them at the scene",
  messages: "detectives already read the texts",
  internet_searches: "police found the search history",
  forensic: "the forensics don't match the story",
  codefendant_statement: "the co-defendant already talked",
  surviving_victim: "the victim survived to tell police",
  victim_recording: "the victim recorded it",
};

export function makeHook(f: CaseFacts): string {
  const cover = COVER[f.cover_story_type];
  const subject = `The ${role(f)}${cover ? ` ${cover}` : ""}`;
  const known = f.contradicting_evidence[0];
  return `${subject} has no idea ${known ? KNOWS[known] : "what detectives already know"}`;
}

/** Hash of the facts a hook is written from. A stored AI hook is used only while this still matches. */
export function hookFactsKey(f: CaseFacts): string {
  const s = primarySuspect(f);
  const basis = [s?.sex, f.relationship, f.cover_story_type, f.cover_story_text, f.contradicting_evidence, f.motive, f.status];
  return createHash("sha256").update(JSON.stringify(basis)).digest("hex").slice(0, 16);
}
