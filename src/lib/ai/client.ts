// One shared Anthropic SDK client pointed at the OpenLux gateway, plus the call layer used by
// every AI step: usage/cost logging, stop_reason checks, JSON output and feature step-downs.
//
// JSON output, in order of preference (see config/ai.json "features"):
//  1. Structured outputs: output_config.format = zodOutputFormat(schema) on messages.create.
//     We parse with the format's own parser AFTER checking stop_reason. (messages.parse throws on
//     truncated output before stop_reason can be read, which would hide max_tokens cut-offs.)
//  2. JSON-only prompt: the JSON Schema goes in the system prompt, the reply is validated with
//     zod, and on a validation error we retry once with the error. No assistant prefill.
// If the gateway rejects an optional feature with HTTP 400, the session turns that feature off
// for the rest of the run (structured outputs, then effort, then prompt caching) and notes it.
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { aiConfig, priceFor, type AiConfig } from "../config";
import type { AiCallLog } from "../types";
import { jsonOnlyInstruction, jsonRetryMessage } from "./prompts";

export const OPENLUX_DEFAULT_BASE_URL = "https://api.openlux.ai";

/** The model stopped without a usable answer (refusal or cut off). The item needs a person. */
export class NeedsReviewError extends Error {
  override name = "NeedsReviewError";
}
/** The AI cannot be used at all (no key, bad key, no credit, unknown model). Stop calling it. */
export class AiUnavailableError extends Error {
  override name = "AiUnavailableError";
}

let shared: Anthropic | null = null;

export function getClient(): Anthropic {
  const apiKey = process.env.OPENLUX_API_KEY;
  if (!apiKey) throw new AiUnavailableError("OPENLUX_API_KEY is not set");
  shared ??= new Anthropic({
    apiKey,
    baseURL: process.env.OPENLUX_BASE_URL || OPENLUX_DEFAULT_BASE_URL,
    maxRetries: 4, // the SDK retries 408/409/429/5xx and connection errors with backoff
    timeout: 120_000,
  });
  return shared;
}

/** Short error text for logs. Never includes the API key (the SDK does not put it in messages). */
export function errorText(e: unknown): string {
  const raw =
    e instanceof Anthropic.APIError ? `HTTP ${e.status ?? "network"}: ${e.message}` : e instanceof Error ? e.message : String(e);
  return raw.replace(/\s+/g, " ").slice(0, 300);
}

/** Errors that will fail every call the same way: stop the AI stage instead of retrying per item. */
function isFatal(e: unknown): boolean {
  return (
    e instanceof Anthropic.AuthenticationError ||
    e instanceof Anthropic.PermissionDeniedError ||
    e instanceof Anthropic.NotFoundError ||
    (e instanceof Anthropic.APIError && e.status === 402)
  );
}

type Step = AiCallLog["step"];
type Effort = AiConfig["effort"]["extract"];
type Features = { structured_outputs: boolean; effort: boolean; prompt_caching: boolean };

export interface CallOptions {
  step: Step;
  model: string;
  system: string;
  user: string;
  effort: Effort;
  maxTokens: number;
  item_id?: string;
  case_id?: string;
}

export function costUsd(model: string, u: Pick<AiCallLog, "input_tokens" | "output_tokens" | "cache_read_input_tokens" | "cache_creation_input_tokens">): number {
  const p = priceFor(model);
  if (!p) return 0;
  return (
    (u.input_tokens * p.input +
      u.cache_read_input_tokens * p.input * 0.1 +
      u.cache_creation_input_tokens * p.input * 1.25 +
      u.output_tokens * p.output) /
    1_000_000
  );
}

/** Per-run AI state: the call log and which optional features are still on. */
export class AiSession {
  readonly calls: AiCallLog[] = [];
  readonly notes: string[] = [];
  features: Features;
  private unavailable: string | null = null;

  constructor(
    private readonly clientFactory: () => Anthropic = getClient,
    readonly cfg: AiConfig = aiConfig,
  ) {
    this.features = {
      structured_outputs: cfg.features.structured_outputs,
      effort: cfg.features.effort,
      prompt_caching: cfg.features.prompt_caching,
    };
  }

  get unavailableReason(): string | null {
    return this.unavailable;
  }

  totals() {
    const t = { calls: this.calls.length, input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cost_usd: 0 };
    for (const c of this.calls) {
      t.input_tokens += c.input_tokens;
      t.output_tokens += c.output_tokens;
      t.cache_read_input_tokens += c.cache_read_input_tokens;
      t.cost_usd += c.cost_usd;
    }
    return t;
  }

  private record(o: CallOptions, msg: Anthropic.Message | null, error?: string) {
    const u = msg?.usage;
    const usage = {
      input_tokens: u?.input_tokens ?? 0,
      output_tokens: u?.output_tokens ?? 0,
      cache_read_input_tokens: u?.cache_read_input_tokens ?? 0,
      cache_creation_input_tokens: u?.cache_creation_input_tokens ?? 0,
    };
    this.calls.push({
      step: o.step,
      model: o.model,
      item_id: o.item_id,
      case_id: o.case_id,
      ...usage,
      cost_usd: costUsd(o.model, usage),
      stop_reason: msg?.stop_reason ?? null,
      ok: !error,
      error,
    });
  }

  /** Turns off one optional feature after a 400, unless another call already did. */
  private stepDown(used: Features, wantsFormat: boolean, e: unknown): boolean {
    const same = JSON.stringify(used) === JSON.stringify(this.features);
    if (!same) return true; // features already changed by a parallel call: just retry
    const order: (keyof Features)[] = wantsFormat
      ? ["structured_outputs", "effort", "prompt_caching"]
      : ["effort", "prompt_caching"];
    const next = order.find((k) => this.features[k]);
    if (!next) return false;
    this.features = { ...this.features, [next]: false };
    this.notes.push(`Gateway rejected a request (${errorText(e)}); turned off "${next}" for the rest of this run.`);
    return true;
  }

  /**
   * Sends one request. Handles fatal errors, step-downs and stop_reason, and logs usage.
   * `format` is only sent while structured outputs are on.
   */
  private async send(
    o: CallOptions,
    messages: Anthropic.MessageParam[],
    format?: ReturnType<typeof zodOutputFormat>,
    jsonSystemSuffix = "",
  ): Promise<{ msg: Anthropic.Message; text: string; usedFormat: boolean }> {
    if (this.unavailable) throw new AiUnavailableError(this.unavailable);
    for (;;) {
      const used = { ...this.features };
      const useFormat = !!format && used.structured_outputs;
      const systemText = useFormat ? o.system : o.system + jsonSystemSuffix;
      const params: Anthropic.MessageCreateParamsNonStreaming = {
        model: o.model,
        max_tokens: o.maxTokens,
        system: [
          used.prompt_caching
            ? { type: "text", text: systemText, cache_control: { type: "ephemeral" } }
            : { type: "text", text: systemText },
        ],
        messages,
      };
      const output_config: Anthropic.OutputConfig = {};
      if (used.effort) output_config.effort = o.effort;
      if (useFormat) output_config.format = format;
      if (Object.keys(output_config).length) params.output_config = output_config;

      let msg: Anthropic.Message;
      try {
        msg = await this.clientFactory().messages.create(params);
      } catch (e) {
        if (e instanceof AiUnavailableError) {
          this.unavailable = e.message;
          throw e;
        }
        if (isFatal(e)) {
          this.unavailable = errorText(e);
          this.record(o, null, this.unavailable);
          throw new AiUnavailableError(this.unavailable);
        }
        if (e instanceof Anthropic.BadRequestError && this.stepDown(used, !!format, e)) continue;
        this.record(o, null, errorText(e));
        throw e;
      }

      // Always check stop_reason before reading the content.
      if (msg.stop_reason === "refusal") {
        const cat = msg.stop_details?.category;
        this.record(o, msg, "refusal");
        throw new NeedsReviewError(`The model declined this item${cat ? ` (${cat})` : ""}`);
      }
      if (msg.stop_reason === "max_tokens") {
        this.record(o, msg, "max_tokens");
        throw new NeedsReviewError(`The answer was cut off at max_tokens (${o.maxTokens})`);
      }
      this.record(o, msg);
      const text = msg.content
        .filter((b): b is Anthropic.TextBlock => b.type === "text")
        .map((b) => b.text)
        .join("");
      return { msg, text, usedFormat: useFormat };
    }
  }

  /** A plain-text answer. */
  async text(o: CallOptions): Promise<string> {
    const { text } = await this.send(o, [{ role: "user", content: o.user }]);
    return text.trim();
  }

  /** A JSON answer validated against `schema`. */
  async json<S extends z.ZodType>(o: CallOptions, schema: S): Promise<z.infer<S>> {
    const format = zodOutputFormat(schema);
    const suffix = jsonOnlyInstruction(z.toJSONSchema(schema));
    const messages: Anthropic.MessageParam[] = [{ role: "user", content: o.user }];

    const first = await this.send(o, messages, format, suffix);
    if (first.usedFormat) {
      try {
        return format.parse(first.text) as z.infer<S>;
      } catch (e) {
        // Constrained output should always parse; if not, fall through to one corrective retry.
        this.notes.push(`Structured output did not validate for ${o.step} (${errorText(e)}); retried once.`);
      }
    }
    const parsed = parseJson(schema, first.text);
    if (parsed.ok) return parsed.value;

    // One retry with the validation error. The conversation ends on a user turn (no prefill).
    const retry = await this.send(
      o,
      [...messages, { role: "assistant", content: first.text || "{}" }, { role: "user", content: jsonRetryMessage(parsed.error) }],
      format,
      suffix,
    );
    const again = retry.usedFormat ? safe(() => format.parse(retry.text) as z.infer<S>) : parseJson(schema, retry.text);
    if (again.ok) return again.value;
    throw new NeedsReviewError(`The answer was not valid JSON after one retry: ${again.error}`);
  }
}

function safe<T>(fn: () => T): { ok: true; value: T } | { ok: false; error: string } {
  try {
    return { ok: true, value: fn() };
  } catch (e) {
    return { ok: false, error: errorText(e) };
  }
}

/** Parses a JSON reply (tolerating code fences or text around the object) and validates it. */
export function parseJson<S extends z.ZodType>(
  schema: S,
  text: string,
): { ok: true; value: z.infer<S> } | { ok: false; error: string } {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < start) return { ok: false, error: "no JSON object found" };
  let data: unknown;
  try {
    data = JSON.parse(text.slice(start, end + 1));
  } catch (e) {
    return { ok: false, error: `invalid JSON (${errorText(e)})` };
  }
  const r = schema.safeParse(data);
  if (r.success) return { ok: true, value: r.data };
  return {
    ok: false,
    error: r.error.issues
      .slice(0, 8)
      .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("; "),
  };
}
