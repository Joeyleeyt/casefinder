// Hook sentence (Haiku): "[Role] has no idea [what police know]".
// Falls back to the template in pipeline/hook.ts when the call fails or the answer is off-format.
import { aiConfig } from "../config";
import { hookFactsKey, makeHook, role } from "../pipeline/hook";
import type { CaseFacts, CaseRecord } from "../types";
import { AiSession, AiUnavailableError, errorText } from "./client";
import { HOOK_SYSTEM, hookUser } from "./prompts";

export type HookResult = { text: string; source: "ai" | "template"; error?: string };

export function makeHookWriter(session: AiSession, cfg = aiConfig) {
  return async (record: CaseRecord, facts: CaseFacts): Promise<HookResult> => {
    try {
      const raw = await session.text({
        step: "hook",
        model: cfg.models.hook,
        system: HOOK_SYSTEM,
        user: hookUser(facts, role(facts)),
        effort: cfg.effort.hook,
        maxTokens: cfg.max_tokens.hook,
        case_id: record.id,
      });
      const line = cleanHook(raw);
      if (line) return { text: line, source: "ai" };
      return { text: makeHook(facts), source: "template", error: "Answer was not a one-line hook" };
    } catch (e) {
      if (e instanceof AiUnavailableError) throw e;
      return { text: makeHook(facts), source: "template", error: errorText(e) };
    }
  };
}

/** One line, no quotes, must contain "has no idea" and no more than ~30 words. */
export function cleanHook(raw: string): string | null {
  const line = raw.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  const cleaned = line.replace(/^[-*•\s]+/, "").replace(/^["“'‘]+|["”'’]+$/g, "").trim();
  if (!/has no idea/i.test(cleaned)) return null;
  if (cleaned.split(/\s+/).length > 30 || cleaned.length > 220) return null;
  return cleaned;
}

export { hookFactsKey };
