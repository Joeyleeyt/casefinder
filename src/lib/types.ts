// Core data types for Case Finder.
// `CaseFacts` is the flat, merged case record. The AI extraction step (later) fills
// a Partial<CaseFacts> per item; in this mock build those come from src/lib/mock/items.ts.

export type Tri = "yes" | "no" | "unknown";

export type Status =
  | "charged"
  | "trial"
  | "convicted"
  | "sentenced"
  | "appeal_pending"
  | "acquitted_or_dismissed"
  | "unknown";

export type Relationship =
  | "spouse"
  | "partner"
  | "ex_partner"
  | "love_rival"
  | "parent"
  | "child"
  | "other_family"
  | "friend"
  | "stranger"
  | "other"
  | "unknown";

export type CoverStoryType =
  | "intruder"
  | "missing_person"
  | "accident"
  | "self_defence"
  | "alibi"
  | "blamed_someone_else"
  | "none"
  | "unknown";

export type Motive =
  | "affair"
  | "insurance_or_money"
  | "jealousy"
  | "custody"
  | "argument"
  | "robbery"
  | "unknown";

export type EvidenceKind =
  | "surveillance_video"
  | "doorbell_camera"
  | "phone_location"
  | "messages"
  | "internet_searches"
  | "victim_recording"
  | "surviving_victim"
  | "codefendant_statement"
  | "forensic";

export type RecordingKind = "bodycam" | "911_audio" | "cctv" | "jail_calls";

export type SourceType = "news" | "prosecutor" | "police" | "court";

/** Where an item was collected from. */
export type Collector = "serper" | "rss" | "agency" | "mock";

export interface Suspect {
  name: string;
  age: number | null;
  sex: "female" | "male" | "unknown";
  role: "primary" | "codefendant";
}

export interface Victim {
  name: string | null;
  age: number | null;
  survived: Tri;
}

export interface CaseFacts {
  suspects: Suspect[];
  victims: Victim[];
  relationship: Relationship;
  crime_type: "homicide" | "attempted_murder" | "murder_for_hire" | "other" | "unknown";
  crime_date: string | null;
  city: string | null;
  county: string | null;
  state: string | null;
  country_is_us: Tri;
  investigating_agency: string | null;
  agency_case_number: string | null;
  court_case_number: string | null;
  prosecuting_office: string | null;
  status: Status;
  arrested: Tri;
  charged: Tri;
  charged_as_adult: Tri;
  juvenile_court: Tri;
  outcome: string | null;
  sentence_text: string | null;
  sentence_years: number | null;
  sentence_is_life: Tri;
  sentence_date: string | null;
  suspect_interviewed: Tri;
  interview_played_in_court: Tri;
  interview_date: string | null;
  invoked_counsel: Tri;
  confessed_immediately: Tri;
  turned_self_in: Tri;
  arrested_at_scene: Tri;
  standoff: Tri;
  competency_or_insanity: Tri;
  interpreter_or_non_english: Tri;
  cover_story_type: CoverStoryType;
  cover_story_text: string | null;
  contradicting_evidence: EvidenceKind[];
  other_recordings: RecordingKind[];
  motive: Motive;
  family_involved: string | null;
  codefendants_blamed_each_other: Tri;
  child_victim: Tri;
  mental_health: Tri;
  spree_or_chase: Tri;
  gore: Tri;
  federal_case: Tri;
  suspect_deceased: Tri;
  murder_suicide: Tri;
}

export type FactKey = keyof CaseFacts;

/** A quote supporting one field, as returned by extraction. */
export interface ExtractedEvidence {
  field: FactKey;
  quote: string;
  confidence: "high" | "medium" | "low";
}

/** A quote attached to a merged case field, with where it came from. */
export interface FieldEvidence extends ExtractedEvidence {
  url: string;
  item_id: string;
  publisher: string;
}

/** One collected article / press release. */
export interface Item {
  id: string;
  url: string;
  title: string;
  publisher: string;
  published_at: string; // ISO date
  source_type: SourceType;
  state: string | null;
  excerpt: string;
  /** Which collector found it (absent on old mock data). */
  collector?: Collector;
  /** The search query (without the state) that first found it; absent for agency feeds and old items. */
  found_by?: string;
  found_by_group?: "broad" | "precise" | "recheck";
  /** Found by the weekly re-check for this Watchlist case. Merging may use it as a hint (see findHintedCase). */
  recheck_case_id?: string;
  /** The article text could not be fetched (paywall, block, robots.txt, too short). Extraction was skipped. */
  text_unavailable?: string;
  /** The AI could not finish (refusal or output cut off). A person should look at it. */
  needs_review?: string;
  /** Verified extraction (quotes + facts, no full text). Kept so cases can be rebuilt on merge/split. */
  extraction?: { facts: Partial<CaseFacts>; evidence: ExtractedEvidence[] };
}

export interface ManualOverride {
  value: unknown;
  by: string;
  at: string;
}

export interface YoutubeVideo {
  channel: string;
  title: string;
  views: number;
  url: string;
}

export interface StatusChange {
  status: Status;
  source_item_id: string;
  source_date: string;
}

export type SecondPass = Record<string, boolean | string>;

/** What is stored for each case. Scores/gates/lists are derived on read from config. */
export interface CaseRecord {
  id: string;
  facts: CaseFacts;
  evidence: Partial<Record<FactKey, FieldEvidence[]>>;
  item_ids: string[];
  status_history: StatusChange[];
  overrides: Partial<Record<FactKey, ManualOverride>>;
  youtube_coverage: YoutubeVideo[] | null; // null = not checked yet
  decision: "approved" | "rejected" | null;
  reject_reason: string | null;
  notes: string | null;
  second_pass: SecondPass;
  /** AI-written hook. Used only while facts_key still matches the case facts; otherwise the template is used. */
  hook?: { text: string; facts_key: string; model: string; at: string };
  /** When the weekly re-check last searched for news on this case. */
  rechecked_at?: string;
  created_at: string;
  updated_at: string;
}

export type GateResult = "pass" | "fail" | "unknown";

export interface Gate {
  id: number;
  name: string;
  result: GateResult;
  detail: string;
  /** Plain-language instruction shown under "To verify" when result is unknown. */
  verify?: string;
}

export interface Signal {
  key: string;
  label: string;
  points: number; // configured points (negative for penalties)
  applied: boolean;
  known: boolean;
  why: string;
  evidence?: FieldEvidence;
  kind: "positive" | "penalty" | "experimental";
}

export type ListName = "ready" | "watchlist" | "archive";
export type Bucket = "shortlist" | "review" | "archive";

export interface EvaluatedCase {
  record: CaseRecord;
  facts: CaseFacts; // with manual overrides applied
  gates: Gate[];
  signals: Signal[];
  score: number;
  signals_known: number;
  signals_total: number;
  bucket: Bucket;
  list: ListName;
  archived_why: string | null;
  to_verify: string[];
  date_flags: string[];
  badges: string[];
  hook: string;
  primary_suspect: Suspect | null;
}

export interface RunLogEntry {
  item_id: string;
  title: string;
  publisher: string;
  outcome:
    | "dropped_prefilter"
    | "dropped_relevance"
    | "new_case"
    | "merged"
    | "dropped_gate_juvenile"
    | "blocked_acquitted"
    | "needs_review"
    | "text_unavailable"
    | "ai_error";
  detail: string;
  source?: Collector;
  case_id?: string;
  quote_problems: string[];
}

/** One AI call, as logged in the run. No article text or names are stored here. */
export interface AiCallLog {
  step: "relevance" | "extract" | "hook" | "identify";
  model: string;
  item_id?: string;
  case_id?: string;
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens: number;
  cache_creation_input_tokens: number;
  cost_usd: number;
  stop_reason: string | null;
  ok: boolean;
  error?: string;
}

/** Collection stats for a live run. */
export interface CollectStats {
  by_collector: Partial<Record<Collector, number>>;
  serper_calls: number;
  serper_max_calls: number;
  used_rss_fallback: boolean;
  duplicates: { title: string; publisher: string; url: string; duplicate_of: string }[];
  already_seen: number;
  prefilter_dropped: number;
  left_for_later: number;
  text_unavailable_domains: Record<string, { count: number; reasons: string[] }>;
  notes: string[];
  /** Look-back window of the run in days (1 = daily run; more = `--since` backfill). */
  since_days?: number;
  /** Raw Serper/RSS results per query text, before dedupe. */
  by_query?: Record<string, number>;
}

export interface Run {
  id: string;
  started_at: string;
  finished_at: string;
  items_in: number;
  log: RunLogEntry[];
  mode?: "demo" | "live";
  /** daily collection, a --since backfill, or the weekly Watchlist re-check. Absent on older runs. */
  kind?: "daily" | "backfill" | "recheck";
  collect?: CollectStats;
  ai_calls?: AiCallLog[];
  /** Feature step-downs and other run-level notes about AI calls. */
  ai_notes?: string[];
}

export interface AuditEntry {
  at: string;
  actor: string;
  action: string;
  case_id?: string;
  detail: Record<string, unknown>;
}

export interface BlockedKey {
  key: string;
  state: string | null;
  reason: string;
  created_at: string;
}

export interface Store {
  version: number;
  cases: CaseRecord[];
  items: Item[];
  runs: Run[];
  audit_log: AuditEntry[];
  blocked_keys: BlockedKey[];
}
