// Relevance filter (Haiku): "Is this item about a homicide, attempted murder or murder-for-hire plot in the US with a named suspect?"
import { aiConfig } from "../config";
import type { RelevanceFilter } from "../pipeline/run";
import { AiSession } from "./client";
import { RelevanceSchema } from "./case-schema";
import { RELEVANCE_SYSTEM, relevanceUser } from "./prompts";

export function makeRelevanceFilter(session: AiSession, cfg = aiConfig): RelevanceFilter {
  return async (item, text) => {
    // The screen only needs the start of the article; extraction always gets the full text.
    const body = text.length > cfg.relevance_max_chars ? `${text.slice(0, cfg.relevance_max_chars)}\n[…]` : text;
    const r = await session.json(
      {
        step: "relevance",
        model: cfg.models.relevance,
        system: RELEVANCE_SYSTEM,
        user: relevanceUser(item, body),
        effort: cfg.effort.relevance,
        maxTokens: cfg.max_tokens.relevance,
        item_id: item.id,
      },
      RelevanceSchema,
    );
    return { relevant: r.relevant, reason: r.reason.trim() || (r.relevant ? "Relevant" : "Not relevant") };
  };
}
