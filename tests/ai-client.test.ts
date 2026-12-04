// The AI call layer, with a fake client: no real API calls.
import Anthropic from "@anthropic-ai/sdk";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { z } from "zod";
import { AiSession, AiUnavailableError, NeedsReviewError, parseJson } from "../src/lib/ai/client";
import { cleanHook } from "../src/lib/ai/hook";
import { aiConfig } from "../src/lib/config";

type Params = Anthropic.MessageCreateParamsNonStreaming;

function message(text: string, stop_reason: Anthropic.Message["stop_reason"] = "end_turn"): Anthropic.Message {
  return {
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: "claude-haiku-5-5",
    content: [{ type: "text", text, citations: null }],
    stop_reason,
    stop_sequence: null,
    usage: { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
  } as unknown as Anthropic.Message;
}

/** A fake client whose messages.create runs `handler`; records every request. */
function fakeSession(handler: (p: Params, n: number) => Anthropic.Message, features = aiConfig.features) {
  const requests: Params[] = [];
  const client = {
    messages: {
      create: async (p: Params) => {
        requests.push({ ...p, messages: [...p.messages] });
        return handler(p, requests.length);
      },
    },
  } as unknown as Anthropic;
  const session = new AiSession(() => client, { ...aiConfig, features: { ...features } });
  return { session, requests };
}

const Schema = z.object({ relevant: z.boolean(), reason: z.string() });
const call = { step: "relevance" as const, model: "claude-haiku-5-5", system: "S", user: "U", effort: "low" as const, maxTokens: 1000, item_id: "itm-1" };
const badRequest = () => new Anthropic.BadRequestError(400, { error: { message: "x" } }, "x", new Headers());
const forbidden = () => new Anthropic.PermissionDeniedError(403, { error: { message: "user quota is not enough" } }, "x", new Headers());

describe("AI call layer", () => {
  it("sends structured outputs, effort and cache_control, and no sampling or thinking params", async () => {
    const { session, requests } = fakeSession(() => message('{"relevant":true,"reason":"Named suspect"}'));
    const r = await session.json(call, Schema);
    assert.deepEqual(r, { relevant: true, reason: "Named suspect" });
    const p = requests[0] as Params & Record<string, unknown>;
    assert.equal(p.output_config?.effort, "low");
    assert.ok(p.output_config?.format, "format sent");
    assert.deepEqual((p.system as Anthropic.TextBlockParam[])[0].cache_control, { type: "ephemeral" });
    for (const k of ["temperature", "top_p", "top_k", "thinking", "tool_choice"]) assert.equal(p[k], undefined, k);
    assert.equal(session.calls.length, 1);
    assert.equal(session.calls[0].input_tokens, 1000);
    assert.ok(session.calls[0].cost_usd > 0);
  });

  it("steps down optional features after a 400 and keeps them off", async () => {
    const { session, requests } = fakeSession((p) => {
      if (p.output_config?.format) throw badRequest();
      return message('{"relevant":false,"reason":"No suspect"}');
    });
    assert.deepEqual(await session.json(call, Schema), { relevant: false, reason: "No suspect" });
    assert.equal(session.features.structured_outputs, false);
    assert.equal(session.features.effort, true);
    assert.match(session.notes[0], /structured_outputs/);
    // The JSON-only path puts the schema in the system prompt instead.
    assert.match((requests[1].system as Anthropic.TextBlockParam[])[0].text, /JSON Schema/);
    await session.json(call, Schema);
    assert.equal(requests.length, 3, "no second 400 once the feature is off");
  });

  it("retries once with the validation error when JSON does not validate (no prefill)", async () => {
    const { session, requests } = fakeSession(
      (_p, n) => message(n === 1 ? '{"relevant":"maybe"}' : '{"relevant":true,"reason":"ok"}'),
      { ...aiConfig.features, structured_outputs: false },
    );
    assert.deepEqual(await session.json(call, Schema), { relevant: true, reason: "ok" });
    const last = requests[1].messages.at(-1)!;
    assert.equal(last.role, "user", "the conversation ends on a user turn");
    assert.match(String(last.content), /did not match/);
  });

  it("marks refusals and max_tokens cut-offs as needs_review", async () => {
    for (const stop of ["refusal", "max_tokens"] as const) {
      const { session } = fakeSession(() => message('{"relevant":tr', stop));
      await assert.rejects(session.json(call, Schema), NeedsReviewError);
      assert.equal(session.calls[0].ok, false);
      assert.equal(session.calls[0].input_tokens, 1000, "usage is still logged");
    }
  });

  it("stops calling after an auth/credit error (403 quota, 401, 402)", async () => {
    const { session, requests } = fakeSession(() => {
      throw forbidden();
    });
    await assert.rejects(session.json(call, Schema), AiUnavailableError);
    await assert.rejects(session.json(call, Schema), AiUnavailableError);
    assert.equal(requests.length, 1, "no second request once unavailable");
    assert.ok(session.unavailableReason);
  });
});

describe("JSON and hook helpers", () => {
  it("parseJson tolerates code fences and reports zod errors", () => {
    assert.deepEqual(parseJson(Schema, '```json\n{"relevant":true,"reason":"x"}\n```'), { ok: true, value: { relevant: true, reason: "x" } });
    const bad = parseJson(Schema, '{"relevant":1}');
    assert.equal(bad.ok, false);
  });

  it("cleanHook accepts one on-format line and rejects the rest", () => {
    assert.equal(cleanHook('"The grieving wife has no idea the doorbell camera caught her."\n'), "The grieving wife has no idea the doorbell camera caught her.");
    assert.equal(cleanHook("Here is a hook about the case."), null);
  });
});
