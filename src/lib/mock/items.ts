// MOCK DATA. Every person, place, agency, publisher and case here is invented for testing.
// Each entry stands in for one collected article plus what the AI steps would return for it:
// `relevance` = Claude Haiku filter result, `extraction` + `evidence` = Claude Sonnet extraction.
// Quotes must appear verbatim in `text`; the pipeline checks this, and one entry (Vasquez-Lowe)
// deliberately has a bad quote so you can see the check working in the Pipeline log.
import type { CaseFacts, ExtractedEvidence, Item, YoutubeVideo } from "../types";

export interface MockItem {
  batch: "initial" | "recheck";
  item: Omit<Item, "excerpt">;
  text: string;
  relevance: { relevant: boolean; reason: string };
  extraction: Partial<CaseFacts>;
  evidence: ExtractedEvidence[];
}

const url = (slug: string) => `https://example.com/mock/${slug}`;

export const MOCK_ITEMS: MockItem[] = [
  // ---------- Case A: FL, arrest story + sentencing release (merge), top score ----------
  {
    batch: "initial",
    item: {
      id: "itm-a1", url: url("kell-charged"), title: "Port Avery woman charged in husband's shooting death",
      publisher: "Port Avery Ledger (mock)", published_at: "2024-03-14", source_type: "news", state: "FL",
    },
    text:
      "Marissa Kell, 41, was charged Tuesday with first-degree murder in the death of her husband, Trent Kell, 44. " +
      "According to the arrest affidavit, Kell told deputies a masked intruder had shot her husband while she slept. " +
      "Detectives said a neighbor's doorbell camera showed no one entering the home that night, and cell phone records " +
      "placed her in the garage minutes before the 911 call. Kell initially denied any involvement during a four-hour " +
      "interview with investigators. Deputies said Kell had recently increased her husband's life insurance policy to " +
      "$1.2 million. Palmetto County Sheriff's Office case number 24-008812.",
    relevance: { relevant: true, reason: "Homicide; named suspect Marissa Kell" },
    extraction: {
      suspects: [{ name: "Marissa Kell", age: 41, sex: "female", role: "primary" }],
      victims: [{ name: "Trent Kell", age: 44, survived: "no" }],
      relationship: "spouse", crime_type: "homicide", crime_date: "2024-03-09",
      city: "Port Avery", county: "Palmetto", state: "FL", country_is_us: "yes",
      investigating_agency: "Palmetto County Sheriff's Office (mock)", agency_case_number: "24-008812",
      status: "charged", arrested: "yes", charged: "yes",
      suspect_interviewed: "yes", interview_date: "2024-03-12", confessed_immediately: "no",
      interpreter_or_non_english: "no",
      cover_story_type: "intruder", cover_story_text: "Told deputies a masked intruder shot her husband while she slept",
      contradicting_evidence: ["doorbell_camera", "phone_location"], motive: "insurance_or_money",
    },
    evidence: [
      { field: "crime_type", quote: "charged Tuesday with first-degree murder in the death of her husband", confidence: "high" },
      { field: "relationship", quote: "in the death of her husband, Trent Kell, 44", confidence: "high" },
      { field: "status", quote: "was charged Tuesday with first-degree murder", confidence: "high" },
      { field: "cover_story_type", quote: "Kell told deputies a masked intruder had shot her husband while she slept", confidence: "high" },
      { field: "contradicting_evidence", quote: "a neighbor's doorbell camera showed no one entering the home that night", confidence: "high" },
      { field: "contradicting_evidence", quote: "cell phone records placed her in the garage minutes before the 911 call", confidence: "high" },
      { field: "suspect_interviewed", quote: "during a four-hour interview with investigators", confidence: "high" },
      { field: "confessed_immediately", quote: "Kell initially denied any involvement", confidence: "high" },
      { field: "motive", quote: "had recently increased her husband's life insurance policy to $1.2 million", confidence: "medium" },
    ],
  },
  {
    batch: "initial",
    item: {
      id: "itm-a2", url: url("kell-sentenced"), title: "Port Avery woman sentenced to life for husband's murder",
      publisher: "Office of the State Attorney (mock)", published_at: "2025-06-20", source_type: "prosecutor", state: "FL",
    },
    text:
      "Marissa Kell, 42, was sentenced to life in prison on Friday after a Palmetto County jury found her guilty of " +
      "first-degree murder in the March 2024 shooting death of her husband, Trent Kell. During the trial, jurors watched " +
      "the recorded interview in which Kell repeated her story about an intruder. Prosecutors said her mother, Linda Ames, " +
      "contacted detectives after Kell asked her to hide a handgun. Court case number 2024-CF-001377.",
    relevance: { relevant: true, reason: "Homicide sentencing; named suspect Marissa Kell" },
    extraction: {
      suspects: [{ name: "Marissa Kell", age: 42, sex: "female", role: "primary" }],
      victims: [{ name: "Trent Kell", age: null, survived: "no" }],
      relationship: "spouse", crime_type: "homicide", county: "Palmetto", state: "FL",
      prosecuting_office: "Office of the State Attorney (mock)", court_case_number: "2024-CF-001377",
      status: "sentenced", outcome: "Found guilty by a jury", sentence_text: "Life in prison", sentence_is_life: "yes",
      sentence_date: "2025-06-20", interview_played_in_court: "yes",
      family_involved: "Her mother contacted detectives after Kell asked her to hide a handgun",
    },
    evidence: [
      { field: "status", quote: "was sentenced to life in prison on Friday", confidence: "high" },
      { field: "sentence_text", quote: "was sentenced to life in prison", confidence: "high" },
      { field: "crime_type", quote: "found her guilty of first-degree murder", confidence: "high" },
      { field: "relationship", quote: "shooting death of her husband, Trent Kell", confidence: "high" },
      { field: "interview_played_in_court", quote: "jurors watched the recorded interview", confidence: "high" },
      { field: "family_involved", quote: "her mother, Linda Ames, contacted detectives after Kell asked her to hide a handgun", confidence: "high" },
    ],
  },

  // ---------- Case B: TX, love rival, family in the interview ----------
  {
    batch: "initial",
    item: {
      id: "itm-b1", url: url("pruitt-sentenced"), title: "Harlan County woman gets 45 years for killing romantic rival",
      publisher: "Harlan County District Attorney (mock)", published_at: "2025-09-03", source_type: "prosecutor", state: "TX",
    },
    text:
      "Jolene Pruitt, 33, was sentenced to 45 years in prison after pleading guilty to murder in the death of Casey Rourke, 29, " +
      "who had been dating Pruitt's ex-boyfriend. Pruitt told investigators she had been at a movie theater all evening, but " +
      "text messages she sent that night and surveillance video from a gas station contradicted her account. Pruitt's mother " +
      "drove her to the sheriff's office and sat with her during the interview. Prosecutors said jealousy drove the attack. " +
      "Harlan County Sheriff's Office case 23-41190; cause number 23-CR-2208.",
    relevance: { relevant: true, reason: "Homicide plea and sentence; named suspect Jolene Pruitt" },
    extraction: {
      suspects: [{ name: "Jolene Pruitt", age: 33, sex: "female", role: "primary" }],
      victims: [{ name: "Casey Rourke", age: 29, survived: "no" }],
      relationship: "love_rival", crime_type: "homicide", city: "Mesa Verde", county: "Harlan", state: "TX",
      country_is_us: "yes", investigating_agency: "Harlan County Sheriff's Office (mock)",
      agency_case_number: "23-41190", court_case_number: "23-CR-2208",
      prosecuting_office: "Harlan County District Attorney (mock)",
      status: "sentenced", arrested: "yes", charged: "yes", outcome: "Pleaded guilty",
      sentence_text: "45 years in prison", sentence_years: 45, sentence_is_life: "no", sentence_date: "2025-09-02",
      suspect_interviewed: "yes", interview_date: "2023-05-18", confessed_immediately: "no", interpreter_or_non_english: "no",
      cover_story_type: "alibi", cover_story_text: "Said she was at a movie theater all evening",
      contradicting_evidence: ["messages", "surveillance_video"], motive: "jealousy",
      family_involved: "Her mother drove her to the sheriff's office and sat in on the interview",
    },
    evidence: [
      { field: "crime_type", quote: "pleading guilty to murder in the death of Casey Rourke", confidence: "high" },
      { field: "relationship", quote: "who had been dating Pruitt's ex-boyfriend", confidence: "medium" },
      { field: "status", quote: "was sentenced to 45 years in prison", confidence: "high" },
      { field: "sentence_text", quote: "sentenced to 45 years in prison", confidence: "high" },
      { field: "cover_story_type", quote: "Pruitt told investigators she had been at a movie theater all evening", confidence: "high" },
      { field: "suspect_interviewed", quote: "Pruitt told investigators", confidence: "high" },
      { field: "confessed_immediately", quote: "she had been at a movie theater all evening", confidence: "medium" },
      { field: "contradicting_evidence", quote: "text messages she sent that night and surveillance video from a gas station contradicted her account", confidence: "high" },
      { field: "family_involved", quote: "Pruitt's mother drove her to the sheriff's office and sat with her during the interview", confidence: "high" },
      { field: "motive", quote: "jealousy drove the attack", confidence: "high" },
    ],
  },

  // ---------- Case C: OH, appeal pending + already covered on YouTube ----------
  {
    batch: "initial",
    item: {
      id: "itm-c1", url: url("fenn-sentenced"), title: "Lakemont man sentenced to life in wife's death; appeal filed",
      publisher: "Lakemont Courier (mock)", published_at: "2024-11-12", source_type: "news", state: "OH",
    },
    text:
      "Derek Fenn, 47, was sentenced to life in prison for the murder of his wife, Alyssa Fenn, 45. Fenn reported his wife " +
      "missing in January 2023 and told detectives she had left after an argument. Cell phone records placed Fenn at the " +
      "reservoir where her body was later found. Prosecutors said Fenn stood to collect a $500,000 life insurance payout. " +
      "Fenn's attorney has filed a notice of appeal. Lakemont Police Department case 23-000417; case number CR-2023-0912.",
    relevance: { relevant: true, reason: "Homicide sentencing; named suspect Derek Fenn" },
    extraction: {
      suspects: [{ name: "Derek Fenn", age: 47, sex: "male", role: "primary" }],
      victims: [{ name: "Alyssa Fenn", age: 45, survived: "no" }],
      relationship: "spouse", crime_type: "homicide", crime_date: "2023-01-07", city: "Lakemont", county: "Brandt", state: "OH",
      country_is_us: "yes", investigating_agency: "Lakemont Police Department (mock)",
      agency_case_number: "23-000417", court_case_number: "CR-2023-0912",
      status: "appeal_pending", arrested: "yes", charged: "yes",
      sentence_text: "Life in prison", sentence_is_life: "yes", sentence_date: "2024-11-08",
      suspect_interviewed: "yes", confessed_immediately: "no",
      cover_story_type: "missing_person", cover_story_text: "Reported his wife missing and said she left after an argument",
      contradicting_evidence: ["phone_location"], motive: "insurance_or_money",
    },
    evidence: [
      { field: "crime_type", quote: "sentenced to life in prison for the murder of his wife", confidence: "high" },
      { field: "relationship", quote: "for the murder of his wife, Alyssa Fenn", confidence: "high" },
      { field: "status", quote: "Fenn's attorney has filed a notice of appeal", confidence: "high" },
      { field: "sentence_text", quote: "was sentenced to life in prison", confidence: "high" },
      { field: "cover_story_type", quote: "Fenn reported his wife missing in January 2023 and told detectives she had left after an argument", confidence: "high" },
      { field: "suspect_interviewed", quote: "told detectives she had left after an argument", confidence: "high" },
      { field: "confessed_immediately", quote: "told detectives she had left after an argument", confidence: "medium" },
      { field: "contradicting_evidence", quote: "Cell phone records placed Fenn at the reservoir", confidence: "high" },
      { field: "motive", quote: "stood to collect a $500,000 life insurance payout", confidence: "high" },
    ],
  },

  // ---------- Case D: WA, business partner, mid score (Review bucket) ----------
  {
    batch: "initial",
    item: {
      id: "itm-d1", url: url("okafor-sentenced"), title: "Cedar Falls man sentenced for killing business partner",
      publisher: "Kittredge County Prosecuting Attorney (mock)", published_at: "2025-02-11", source_type: "prosecutor", state: "WA",
    },
    text:
      "Paul Okafor, 52, was sentenced to 18 years in prison for second-degree murder in the shooting death of his business " +
      "partner, Glen Hardy, 58. Okafor told detectives he fired in self-defense during an argument over the company's accounts. " +
      "Surveillance video from the office parking lot showed Hardy walking away when he was shot. Prosecutors said Okafor had " +
      "been taking money from the business. Kittredge County Sheriff's Office case 22-11873.",
    relevance: { relevant: true, reason: "Homicide sentencing; named suspect Paul Okafor" },
    extraction: {
      suspects: [{ name: "Paul Okafor", age: 52, sex: "male", role: "primary" }],
      victims: [{ name: "Glen Hardy", age: 58, survived: "no" }],
      relationship: "other", crime_type: "homicide", city: "Cedar Falls", county: "Kittredge", state: "WA", country_is_us: "yes",
      investigating_agency: "Kittredge County Sheriff's Office (mock)", agency_case_number: "22-11873",
      prosecuting_office: "Kittredge County Prosecuting Attorney (mock)",
      status: "sentenced", arrested: "yes", charged: "yes",
      sentence_text: "18 years in prison", sentence_years: 18, sentence_is_life: "no", sentence_date: "2025-02-10",
      suspect_interviewed: "yes", confessed_immediately: "no", interpreter_or_non_english: "no",
      cover_story_type: "self_defence", cover_story_text: "Said he fired in self-defense during an argument",
      contradicting_evidence: ["surveillance_video"], motive: "insurance_or_money",
    },
    evidence: [
      { field: "crime_type", quote: "second-degree murder in the shooting death", confidence: "high" },
      { field: "relationship", quote: "his business partner, Glen Hardy", confidence: "high" },
      { field: "status", quote: "was sentenced to 18 years in prison", confidence: "high" },
      { field: "sentence_text", quote: "sentenced to 18 years in prison", confidence: "high" },
      { field: "cover_story_type", quote: "Okafor told detectives he fired in self-defense", confidence: "high" },
      { field: "suspect_interviewed", quote: "Okafor told detectives he fired in self-defense", confidence: "high" },
      { field: "confessed_immediately", quote: "he fired in self-defense during an argument over the company's accounts", confidence: "medium" },
      { field: "contradicting_evidence", quote: "Surveillance video from the office parking lot showed Hardy walking away when he was shot", confidence: "high" },
      { field: "motive", quote: "Okafor had been taking money from the business", confidence: "medium" },
    ],
  },

  // ---------- Case E: FL, police arrest post + trial news (merge), Watchlist ----------
  {
    batch: "initial",
    item: {
      id: "itm-e1", url: url("hale-arrest"), title: "Arrest made in Bayside poisoning death",
      publisher: "Bayside Police Department (mock)", published_at: "2025-10-02", source_type: "police", state: "FL",
    },
    text:
      "Bayside Police arrested Tamsin Hale, 36, on a charge of first-degree murder in the death of her boyfriend, " +
      "Ray Collier, 39. Hale is being held at the Palmetto County jail. Case 25-30441.",
    relevance: { relevant: true, reason: "Homicide arrest; named suspect Tamsin Hale" },
    extraction: {
      suspects: [{ name: "Tamsin Hale", age: 36, sex: "female", role: "primary" }],
      victims: [{ name: "Ray Collier", age: 39, survived: "no" }],
      relationship: "partner", crime_type: "homicide", city: "Bayside", county: "Palmetto", state: "FL", country_is_us: "yes",
      investigating_agency: "Bayside Police Department (mock)", agency_case_number: "25-30441",
      status: "charged", arrested: "yes", charged: "yes",
    },
    evidence: [
      { field: "crime_type", quote: "on a charge of first-degree murder in the death of her boyfriend", confidence: "high" },
      { field: "relationship", quote: "her boyfriend, Ray Collier, 39", confidence: "high" },
      { field: "status", quote: "arrested Tamsin Hale, 36, on a charge of first-degree murder", confidence: "high" },
    ],
  },
  {
    batch: "initial",
    item: {
      id: "itm-e2", url: url("hale-trial-date"), title: "Trial date set for Bayside woman accused in boyfriend's poisoning",
      publisher: "Bayside Beacon (mock)", published_at: "2026-10-20", source_type: "news", state: "FL",
    },
    text:
      "A trial date of February 9 has been set for Tamsin Hale, 37, who is accused of poisoning her boyfriend, Ray Collier. " +
      "According to the arrest affidavit, Hale told detectives Collier had accidentally mixed up his medication. Investigators " +
      "found internet searches on Hale's laptop for untraceable poisons, and Collier had named Hale as the beneficiary of a " +
      "$300,000 policy weeks earlier. Hale denied wrongdoing during a recorded interview.",
    relevance: { relevant: true, reason: "Homicide trial; named suspect Tamsin Hale" },
    extraction: {
      suspects: [{ name: "Tamsin Hale", age: 37, sex: "female", role: "primary" }],
      victims: [{ name: "Ray Collier", age: null, survived: "no" }],
      relationship: "partner", crime_type: "homicide", state: "FL",
      status: "trial", suspect_interviewed: "yes", confessed_immediately: "no",
      cover_story_type: "accident", cover_story_text: "Said he accidentally mixed up his medication",
      contradicting_evidence: ["internet_searches"], motive: "insurance_or_money",
    },
    evidence: [
      { field: "status", quote: "A trial date of February 9 has been set", confidence: "high" },
      { field: "relationship", quote: "poisoning her boyfriend, Ray Collier", confidence: "high" },
      { field: "crime_type", quote: "accused of poisoning her boyfriend", confidence: "medium" },
      { field: "cover_story_type", quote: "Hale told detectives Collier had accidentally mixed up his medication", confidence: "high" },
      { field: "suspect_interviewed", quote: "during a recorded interview", confidence: "high" },
      { field: "confessed_immediately", quote: "Hale denied wrongdoing", confidence: "high" },
      { field: "contradicting_evidence", quote: "internet searches on Hale's laptop for untraceable poisons", confidence: "high" },
      { field: "motive", quote: "named Hale as the beneficiary of a $300,000 policy", confidence: "high" },
    ],
  },

  // ---------- Case F: TX, Watchlist; bad quote demo; the weekly re-check moves it to Ready ----------
  {
    batch: "initial",
    item: {
      id: "itm-f1", url: url("vasquez-lowe-charged"), title: "Brookhaven woman charged after husband reported missing",
      publisher: "Brookhaven Herald (mock)", published_at: "2026-04-15", source_type: "news", state: "TX",
    },
    text:
      "Kendra Vasquez-Lowe, 38, has been charged with murder in the death of her husband, Martin Lowe, 40, whose body was " +
      "found three weeks after she reported him missing. Investigators said phone location data showed her car near the " +
      "creek where he was found. Vasquez-Lowe initially denied knowing where her husband had gone.",
    relevance: { relevant: true, reason: "Homicide charge; named suspect Kendra Vasquez-Lowe" },
    extraction: {
      suspects: [{ name: "Kendra Vasquez-Lowe", age: 38, sex: "female", role: "primary" }],
      victims: [{ name: "Martin Lowe", age: 40, survived: "no" }],
      relationship: "spouse", crime_type: "homicide", city: "Brookhaven", county: "Delgado", state: "TX", country_is_us: "yes",
      status: "charged", arrested: "yes", charged: "yes", confessed_immediately: "no",
      cover_story_type: "missing_person", cover_story_text: "Reported her husband missing",
      contradicting_evidence: ["phone_location"],
      invoked_counsel: "yes", // the quote below is NOT in the text: the pipeline resets this to unknown
    },
    evidence: [
      { field: "crime_type", quote: "charged with murder in the death of her husband", confidence: "high" },
      { field: "relationship", quote: "her husband, Martin Lowe, 40", confidence: "high" },
      { field: "status", quote: "has been charged with murder", confidence: "high" },
      { field: "cover_story_type", quote: "three weeks after she reported him missing", confidence: "high" },
      { field: "confessed_immediately", quote: "Vasquez-Lowe initially denied knowing where her husband had gone", confidence: "high" },
      { field: "contradicting_evidence", quote: "phone location data showed her car near the creek", confidence: "high" },
      { field: "invoked_counsel", quote: "she asked for an attorney", confidence: "low" },
    ],
  },
  {
    batch: "recheck",
    item: {
      id: "itm-f2", url: url("vasquez-lowe-sentenced"), title: "Brookhaven woman sentenced to life in husband's death",
      publisher: "Delgado County District Attorney (mock)", published_at: "2026-11-24", source_type: "prosecutor", state: "TX",
    },
    text:
      "Kendra Vasquez-Lowe, 39, was sentenced to life in prison Monday after a jury found her guilty of murder in the death of " +
      "her husband, Martin Lowe. Jurors watched the interrogation video, in which Vasquez-Lowe told detectives her husband had " +
      "left to meet a friend. Court case number 26-CR-0331.",
    relevance: { relevant: true, reason: "Homicide sentencing; named suspect Kendra Vasquez-Lowe" },
    extraction: {
      suspects: [{ name: "Kendra Vasquez-Lowe", age: 39, sex: "female", role: "primary" }],
      victims: [{ name: "Martin Lowe", age: null, survived: "no" }],
      relationship: "spouse", crime_type: "homicide", state: "TX",
      prosecuting_office: "Delgado County District Attorney (mock)", court_case_number: "26-CR-0331",
      status: "sentenced", outcome: "Found guilty by a jury",
      sentence_text: "Life in prison", sentence_is_life: "yes", sentence_date: "2026-11-23",
      suspect_interviewed: "yes", interview_played_in_court: "yes",
    },
    evidence: [
      { field: "status", quote: "was sentenced to life in prison Monday", confidence: "high" },
      { field: "sentence_text", quote: "was sentenced to life in prison", confidence: "high" },
      { field: "crime_type", quote: "found her guilty of murder in the death of her husband", confidence: "high" },
      { field: "relationship", quote: "the death of her husband, Martin Lowe", confidence: "high" },
      { field: "interview_played_in_court", quote: "Jurors watched the interrogation video", confidence: "high" },
      { field: "suspect_interviewed", quote: "Vasquez-Lowe told detectives her husband had left to meet a friend", confidence: "high" },
    ],
  },

  // ---------- Case G: OH, status unknown → Watchlist with "Status unknown" ----------
  {
    batch: "initial",
    item: {
      id: "itm-g1", url: url("sandoval-held"), title: "Woman held in death of partner in Fairmount",
      publisher: "Fairmount Daily (mock)", published_at: "2026-08-30", source_type: "news", state: "OH",
    },
    text:
      "Police in Fairmount are holding Bree Sandoval, 29, in connection with the death of her partner, Leon Marsh, 31. " +
      "Sandoval told officers she had been at her sister's house that night, but a doorbell camera across the street recorded " +
      "her car leaving the couple's home. No further information about the case was released.",
    relevance: { relevant: true, reason: "Homicide; named suspect Bree Sandoval" },
    extraction: {
      suspects: [{ name: "Bree Sandoval", age: 29, sex: "female", role: "primary" }],
      victims: [{ name: "Leon Marsh", age: 31, survived: "no" }],
      relationship: "partner", crime_type: "homicide", city: "Fairmount", state: "OH", country_is_us: "yes",
      status: "unknown", arrested: "yes", suspect_interviewed: "yes", confessed_immediately: "no",
      cover_story_type: "alibi", cover_story_text: "Said she was at her sister's house that night",
      contradicting_evidence: ["doorbell_camera"],
    },
    evidence: [
      { field: "crime_type", quote: "in connection with the death of her partner", confidence: "medium" },
      { field: "relationship", quote: "her partner, Leon Marsh, 31", confidence: "high" },
      { field: "cover_story_type", quote: "Sandoval told officers she had been at her sister's house that night", confidence: "high" },
      { field: "suspect_interviewed", quote: "Sandoval told officers", confidence: "medium" },
      { field: "confessed_immediately", quote: "she had been at her sister's house that night", confidence: "medium" },
      { field: "contradicting_evidence", quote: "a doorbell camera across the street recorded her car leaving the couple's home", confidence: "high" },
    ],
  },

  // ---------- Case H: WA, called 911 and confessed → low score → Archive ----------
  {
    batch: "initial",
    item: {
      id: "itm-h1", url: url("bell-sentenced"), title: "Riverbend man sentenced after calling 911 to confess",
      publisher: "Riverbend Times (mock)", published_at: "2025-05-05", source_type: "news", state: "WA",
    },
    text:
      "Curtis Bell, 61, was sentenced to 22 years in prison for killing his neighbor, Dale Morrow, 64, during a dispute over a " +
      "fence. Bell called 911 and said he had killed his neighbor, and deputies took him into custody at the scene.",
    relevance: { relevant: true, reason: "Homicide sentencing; named suspect Curtis Bell" },
    extraction: {
      suspects: [{ name: "Curtis Bell", age: 61, sex: "male", role: "primary" }],
      victims: [{ name: "Dale Morrow", age: 64, survived: "no" }],
      relationship: "other", crime_type: "homicide", city: "Riverbend", state: "WA", country_is_us: "yes",
      status: "sentenced", arrested: "yes", charged: "yes",
      sentence_text: "22 years in prison", sentence_years: 22, sentence_is_life: "no", sentence_date: "2025-05-02",
      confessed_immediately: "yes", arrested_at_scene: "yes", motive: "argument",
    },
    evidence: [
      { field: "crime_type", quote: "killing his neighbor, Dale Morrow", confidence: "high" },
      { field: "relationship", quote: "killing his neighbor", confidence: "high" },
      { field: "status", quote: "was sentenced to 22 years in prison", confidence: "high" },
      { field: "sentence_text", quote: "sentenced to 22 years in prison", confidence: "high" },
      { field: "confessed_immediately", quote: "Bell called 911 and said he had killed his neighbor", confidence: "high" },
      { field: "arrested_at_scene", quote: "deputies took him into custody at the scene", confidence: "high" },
      { field: "motive", quote: "during a dispute over a fence", confidence: "high" },
    ],
  },

  // ---------- Case I: FL, asked for a lawyer → fails the Interview gate → Archive ----------
  {
    batch: "initial",
    item: {
      id: "itm-i1", url: url("reyes-sentenced"), title: "Seabright man sentenced in roommate's death",
      publisher: "Seabright Sun (mock)", published_at: "2025-08-14", source_type: "news", state: "FL",
    },
    text:
      "Anthony Reyes, 27, was sentenced to 30 years in prison for second-degree murder in the stabbing death of his roommate, " +
      "Kyle Dunn, 26. Reyes asked for a lawyer and declined to speak with investigators after his arrest. Surveillance video " +
      "from the apartment hallway showed Reyes leaving with a bag.",
    relevance: { relevant: true, reason: "Homicide sentencing; named suspect Anthony Reyes" },
    extraction: {
      suspects: [{ name: "Anthony Reyes", age: 27, sex: "male", role: "primary" }],
      victims: [{ name: "Kyle Dunn", age: 26, survived: "no" }],
      relationship: "other", crime_type: "homicide", city: "Seabright", state: "FL", country_is_us: "yes",
      status: "sentenced", arrested: "yes", charged: "yes",
      sentence_text: "30 years in prison", sentence_years: 30, sentence_is_life: "no", sentence_date: "2025-08-12",
      invoked_counsel: "yes", suspect_interviewed: "no", contradicting_evidence: ["surveillance_video"],
    },
    evidence: [
      { field: "crime_type", quote: "second-degree murder in the stabbing death", confidence: "high" },
      { field: "relationship", quote: "his roommate, Kyle Dunn", confidence: "high" },
      { field: "status", quote: "was sentenced to 30 years in prison", confidence: "high" },
      { field: "sentence_text", quote: "sentenced to 30 years in prison", confidence: "high" },
      { field: "invoked_counsel", quote: "Reyes asked for a lawyer and declined to speak with investigators", confidence: "high" },
      { field: "suspect_interviewed", quote: "declined to speak with investigators", confidence: "high" },
      { field: "contradicting_evidence", quote: "Surveillance video from the apartment hallway showed Reyes leaving with a bag", confidence: "high" },
    ],
  },

  // ---------- J: TX juvenile court → dropped at gate, name NOT stored ----------
  {
    batch: "initial",
    item: {
      id: "itm-j1", url: url("juvenile-ridgeview"), title: "Teen to be tried in juvenile court in Ridgeview shooting",
      publisher: "Ridgeview Press (mock)", published_at: "2026-06-02", source_type: "news", state: "TX",
    },
    text:
      "A 15-year-old boy, Tyler Nash, will be tried in juvenile court in the shooting death of Evan Price, 17, prosecutors " +
      "announced. Nash told detectives the gun went off by accident.",
    relevance: { relevant: true, reason: "Homicide; named suspect" },
    extraction: {
      suspects: [{ name: "Tyler Nash", age: 15, sex: "male", role: "primary" }],
      victims: [{ name: "Evan Price", age: 17, survived: "no" }],
      crime_type: "homicide", state: "TX", status: "charged", juvenile_court: "yes",
      cover_story_type: "accident", cover_story_text: "Said the gun went off by accident",
    },
    evidence: [
      { field: "crime_type", quote: "in the shooting death of Evan Price", confidence: "high" },
      { field: "status", quote: "will be tried in juvenile court", confidence: "medium" },
      { field: "juvenile_court", quote: "will be tried in juvenile court", confidence: "high" },
      { field: "cover_story_type", quote: "Nash told detectives the gun went off by accident", confidence: "high" },
    ],
  },

  // ---------- K: OH acquittal → reduced to a minimal blocking key ----------
  {
    batch: "initial",
    item: {
      id: "itm-k1", url: url("quill-acquitted"), title: "Jury acquits Millbrook woman in husband's death",
      publisher: "Millbrook Gazette (mock)", published_at: "2026-03-10", source_type: "news", state: "OH",
    },
    text:
      "A Brandt County jury acquitted Nora Quill, 50, of murder in the death of her husband, Sam Quill, on Thursday. " +
      "Jurors deliberated for six hours.",
    relevance: { relevant: true, reason: "Homicide verdict; named defendant" },
    extraction: {
      suspects: [{ name: "Nora Quill", age: 50, sex: "female", role: "primary" }],
      victims: [{ name: "Sam Quill", age: null, survived: "no" }],
      relationship: "spouse", crime_type: "homicide", crime_date: "2024-07-19", county: "Brandt", state: "OH",
      status: "acquitted_or_dismissed",
    },
    evidence: [
      { field: "status", quote: "jury acquitted Nora Quill, 50, of murder", confidence: "high" },
      { field: "crime_type", quote: "of murder in the death of her husband", confidence: "high" },
      { field: "relationship", quote: "the death of her husband, Sam Quill", confidence: "high" },
    ],
  },

  // ---------- L: NM, very old victim + robbery → low score → Archive ----------
  {
    batch: "initial",
    item: {
      id: "itm-l1", url: url("ortiz-sentenced"), title: "Las Piedras man gets life for killing elderly neighbor in robbery",
      publisher: "Las Piedras Journal (mock)", published_at: "2025-07-22", source_type: "news", state: "NM",
    },
    text:
      "Ruben Ortiz, 34, was sentenced to life in prison for killing Margaret Ellis, 87, during a robbery at her home. Ortiz told " +
      "detectives he had never been inside the house, but forensic evidence linked him to the scene.",
    relevance: { relevant: true, reason: "Homicide sentencing; named suspect Ruben Ortiz" },
    extraction: {
      suspects: [{ name: "Ruben Ortiz", age: 34, sex: "male", role: "primary" }],
      victims: [{ name: "Margaret Ellis", age: 87, survived: "no" }],
      relationship: "stranger", crime_type: "homicide", city: "Las Piedras", state: "NM", country_is_us: "yes",
      status: "sentenced", arrested: "yes", charged: "yes",
      sentence_text: "Life in prison", sentence_is_life: "yes", sentence_date: "2025-07-21",
      suspect_interviewed: "yes", confessed_immediately: "no",
      cover_story_type: "alibi", cover_story_text: "Said he had never been inside the house",
      contradicting_evidence: ["forensic"], motive: "robbery",
    },
    evidence: [
      { field: "crime_type", quote: "sentenced to life in prison for killing Margaret Ellis", confidence: "high" },
      { field: "relationship", quote: "during a robbery at her home", confidence: "medium" },
      { field: "status", quote: "was sentenced to life in prison", confidence: "high" },
      { field: "sentence_text", quote: "sentenced to life in prison", confidence: "high" },
      { field: "cover_story_type", quote: "Ortiz told detectives he had never been inside the house", confidence: "high" },
      { field: "suspect_interviewed", quote: "Ortiz told detectives", confidence: "high" },
      { field: "confessed_immediately", quote: "he had never been inside the house", confidence: "medium" },
      { field: "contradicting_evidence", quote: "forensic evidence linked him to the scene", confidence: "high" },
      { field: "motive", quote: "during a robbery at her home", confidence: "high" },
    ],
  },

  // ---------- M: FL, strong case but old dates → Ready, flagged and sorted lower ----------
  {
    batch: "initial",
    item: {
      id: "itm-m1", url: url("dempsey-sentenced"), title: "Oakridge woman sentenced in 2010 death of husband",
      publisher: "Office of the State Attorney (mock)", published_at: "2020-10-15", source_type: "prosecutor", state: "FL",
    },
    text:
      "Carla Dempsey, 58, was sentenced to life in prison for the 2010 murder of her husband, Howard Dempsey. Dempsey told " +
      "investigators in a 2011 interview that her husband had fallen down the stairs, but a forensic review found injuries " +
      "inconsistent with a fall. Prosecutors said she collected $250,000 from his life insurance policy.",
    relevance: { relevant: true, reason: "Homicide sentencing; named suspect Carla Dempsey" },
    extraction: {
      suspects: [{ name: "Carla Dempsey", age: 58, sex: "female", role: "primary" }],
      victims: [{ name: "Howard Dempsey", age: null, survived: "no" }],
      relationship: "spouse", crime_type: "homicide", crime_date: "2010-02-11", city: "Oakridge", state: "FL", country_is_us: "yes",
      prosecuting_office: "Office of the State Attorney (mock)",
      status: "sentenced", arrested: "yes", charged: "yes",
      sentence_text: "Life in prison", sentence_is_life: "yes", sentence_date: "2020-10-14",
      suspect_interviewed: "yes", interview_date: "2011-05-03", confessed_immediately: "no", interpreter_or_non_english: "no",
      cover_story_type: "accident", cover_story_text: "Said her husband fell down the stairs",
      contradicting_evidence: ["forensic"], motive: "insurance_or_money",
    },
    evidence: [
      { field: "crime_type", quote: "for the 2010 murder of her husband", confidence: "high" },
      { field: "relationship", quote: "murder of her husband, Howard Dempsey", confidence: "high" },
      { field: "status", quote: "was sentenced to life in prison", confidence: "high" },
      { field: "sentence_text", quote: "sentenced to life in prison", confidence: "high" },
      { field: "cover_story_type", quote: "her husband had fallen down the stairs", confidence: "high" },
      { field: "suspect_interviewed", quote: "Dempsey told investigators in a 2011 interview", confidence: "high" },
      { field: "confessed_immediately", quote: "Dempsey told investigators in a 2011 interview that her husband had fallen down the stairs", confidence: "medium" },
      { field: "contradicting_evidence", quote: "a forensic review found injuries inconsistent with a fall", confidence: "high" },
      { field: "motive", quote: "she collected $250,000 from his life insurance policy", confidence: "high" },
    ],
  },

  // ---------- N: not about a homicide → dropped by the keyword prefilter ----------
  {
    batch: "initial",
    item: {
      id: "itm-n1", url: url("burglary-port-avery"), title: "Burglary suspect sentenced in Port Avery",
      publisher: "Port Avery Ledger (mock)", published_at: "2026-09-08", source_type: "news", state: "FL",
    },
    text:
      "A Port Avery man was sentenced to three years in prison for a string of car burglaries downtown. Police recovered " +
      "most of the stolen items.",
    relevance: { relevant: false, reason: "Not a homicide" },
    extraction: {},
    evidence: [],
  },

  // ---------- O: mentions murder but is a book review → dropped by the AI relevance filter ----------
  {
    batch: "initial",
    item: {
      id: "itm-o1", url: url("book-review"), title: "Book review: a small-town murder mystery",
      publisher: "Lakemont Courier (mock)", published_at: "2026-07-01", source_type: "news", state: "OH",
    },
    text:
      "The new novel follows a detective investigating a murder in a quiet lakeside town. The author keeps the suspects " +
      "guessing until the last chapter.",
    relevance: { relevant: false, reason: "Fiction book review, not a real case" },
    extraction: {},
    evidence: [],
  },
];

/** Simulated phase-3 YouTube coverage check, keyed by primary suspect name. */
export const MOCK_YOUTUBE: Record<string, YoutubeVideo[]> = {
  "Derek Fenn": [
    {
      channel: "Mock True Crime Daily",
      title: "The Reservoir Husband (mock video)",
      views: 1240000,
      url: "https://example.com/mock/youtube/reservoir-husband",
    },
  ],
  "Marissa Kell": [
    {
      channel: "Mock Case Files",
      title: "Doorbell camera catches wife's lie (mock video)",
      views: 84000,
      url: "https://example.com/mock/youtube/doorbell-wife",
    },
  ],
};
