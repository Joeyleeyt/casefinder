// Loads and validates /config/*.json. All weights live in those files, never in code.
import { z } from "zod";
import scoringJson from "../../config/scoring.json";
import statesJson from "../../config/states.json";
import reviewJson from "../../config/review.json";
import aiJson from "../../config/ai.json";
import queriesJson from "../../config/queries.json";
import agenciesJson from "../../config/agencies.json";
import calibrationJson from "../../config/calibration.json";

const ScoringConfig = z.object({
  positive: z.object({
    cover_story: z.number(),
    contradicting_evidence: z.number(),
    female_primary_suspect: z.number(),
    partner_or_love_rival: z.number(),
    family_involved: z.number(),
    digital_trail: z.number(),
    affair_or_money_motive: z.number(),
    severe_sentence: z.number(),
  }),
  penalties: z.object({
    immediate_confession: z.number(),
    caught_at_scene: z.number(),
    child_victim: z.number(),
    spree_or_chase: z.number(),
    very_old_victim: z.number(),
    child_kills_parent: z.number(),
    gore: z.number(),
    already_covered: z.number(),
  }),
  experimental: z.object({
    interview_played_in_court: z.object({ enabled: z.boolean(), points: z.number() }),
    codefendants_blamed_each_other: z.object({ enabled: z.boolean(), points: z.number() }),
  }),
  params: z.object({
    child_victim_max_age: z.number(),
    very_old_victim_min_age: z.number(),
    severe_sentence_min_years: z.number(),
    already_covered_min_views: z.number(),
  }),
  // digest: the Telegram digest (every other Monday) lists Ready cases scoring at least this.
  thresholds: z.object({ shortlist: z.number(), review: z.number(), digest: z.number() }),
  date_rules: z.object({
    interview_after_year: z.number(),
    sentenced_within_years: z.number(),
  }),
});

const StatesConfig = z.object({
  active: z.array(z.string().length(2)),
  points: z.record(z.string(), z.number().min(0).max(5)),
});

const ReviewConfig = z.object({
  reject_reasons: z.array(z.string()).min(1),
  second_pass: z.array(
    z.object({ key: z.string(), label: z.string(), required: z.boolean() }),
  ),
});

export type ScoringConfig = z.infer<typeof ScoringConfig>;
export type StatesConfig = z.infer<typeof StatesConfig>;
export type ReviewConfig = z.infer<typeof ReviewConfig>;

// .parse() throws on an invalid config file, so a typo fails loudly instead of scoring wrong.
export const scoringConfig: ScoringConfig = ScoringConfig.parse(scoringJson);
export const statesConfig: StatesConfig = StatesConfig.parse(statesJson);
export const reviewConfig: ReviewConfig = ReviewConfig.parse(reviewJson);

// ---- Phase 1: AI, queries and agency feeds ----

const Effort = z.enum(["low", "medium", "high", "xhigh", "max"]);
const Price = z.object({ input: z.number().min(0), output: z.number().min(0) });

const AiConfig = z.object({
  models: z.object({ relevance: z.string(), hook: z.string(), extract: z.string(), identify: z.string() }),
  effort: z.object({ relevance: Effort, hook: Effort, extract: Effort, identify: Effort }),
  max_tokens: z.object({ relevance: z.number().int(), hook: z.number().int(), extract: z.number().int(), identify: z.number().int() }),
  features: z.object({
    structured_outputs: z.boolean(),
    effort: z.boolean(),
    prompt_caching: z.boolean(),
    batches: z.boolean(),
  }),
  concurrency: z.number().int().min(1).max(10),
  default_limit: z.number().int().min(1),
  confirm_above_items: z.number().int().min(1),
  serper_max_calls_per_run: z.number().int().min(0),
  /** Separate cap for `--since` backfill runs. */
  backfill_max_serper_calls: z.number().int().min(0),
  /** Max Serper result pages per query and state during a backfill. */
  backfill_max_pages: z.number().int().min(1).max(10),
  /** Watchlist re-check (every other Monday): max Serper searches (one per Watchlist case) and how far back to look. */
  recheck_max_serper_calls: z.number().int().min(0),
  recheck_since_days: z.number().int().min(1).max(365),
  /**
   * Scheduled runs (Vercel cron): no new item goes to AI after this many seconds, so the run ends inside
   * the 800-second function limit. Items not reached are left for a later run.
   */
  cron_time_budget_seconds: z.number().int().min(60).max(780),
  /**
   * Scheduled runs: a real run of a job is skipped if the same job finished successfully less than this
   * many hours ago. Re-check and digest are listed every Monday in vercel.json; 240 hours (10 days) makes
   * them run every other Monday. A failed run does not count, so the next Monday tries again.
   */
  cron_min_gap_hours: z.object({
    collect: z.number().min(0),
    recheck: z.number().min(0),
    digest: z.number().min(0),
  }),
  fetch_concurrency: z.number().int().min(1).max(20),
  relevance_max_chars: z.number().int().min(1000),
  extract_max_chars: z.number().int().min(1000),
  /** Transcript characters sent to the calibration "identify" step (the case is named early). */
  identify_max_chars: z.number().int().min(1000),
  estimate_article_chars: z.number().int().min(100),
  estimate_output_tokens: z.object({ relevance: z.number(), extract: z.number(), hook: z.number() }),
  // "_note" is allowed next to the model prices.
  prices: z.record(z.string(), z.union([Price, z.string()])),
});

const QueriesConfig = z.object({
  serper_broad: z.array(z.string().min(1)),
  serper_precise: z.array(z.string().min(1)),
});

const AgenciesConfig = z.object({
  max_age_days: z.number().int().min(1),
  agencies: z.array(
    z.object({
      name: z.string(),
      state: z.string().length(2),
      type: z.enum(["police", "sheriff", "prosecutor"]),
      homepage: z.string().url(),
      feed_url: z.string().url(),
      feed_kind: z.enum(["rss", "rss_app"]),
    }),
  ),
});

const CalibrationConfig = z.object({
  channel_id: z.string().regex(/^UC[\w-]{22}$/),
  channel_name: z.string(),
  per_group: z.number().int().min(5),
  min_age_days: z.number().int().min(0),
  min_minutes: z.number().min(0),
  neighbour_window: z.number().int().min(1),
  rank_by: z.enum(["relative", "views"]),
});
export type CalibrationConfig = z.infer<typeof CalibrationConfig>;
export const calibrationConfig: CalibrationConfig = CalibrationConfig.parse(calibrationJson);

export type AiConfig = z.infer<typeof AiConfig>;
export type QueriesConfig = z.infer<typeof QueriesConfig>;
export type AgenciesConfig = z.infer<typeof AgenciesConfig>;
export type Agency = AgenciesConfig["agencies"][number];

export const aiConfig: AiConfig = AiConfig.parse(aiJson);
export const queriesConfig: QueriesConfig = QueriesConfig.parse(queriesJson);
export const agenciesConfig: AgenciesConfig = AgenciesConfig.parse(agenciesJson);

/** USD per 1M tokens for a model, or null when no price is configured. */
export function priceFor(model: string): { input: number; output: number } | null {
  const p = aiConfig.prices[model];
  return typeof p === "object" ? p : null;
}
