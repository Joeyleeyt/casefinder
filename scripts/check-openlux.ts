// Step 0: checks which Claude API features work through the OpenLux gateway.
// Usage: npm run check:openlux   (loads .env; never prints the key)
// Every request is tiny and uses claude-haiku-5-5 unless stated.
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";

const BASE_URL = process.env.OPENLUX_BASE_URL ?? "https://api.openlux.ai";
const HAIKU = "claude-haiku-5-5";
const SONNET = "claude-sonnet-5-5";

if (!process.env.OPENLUX_API_KEY) {
  console.error("OPENLUX_API_KEY is not set. Run with: npm run check:openlux");
  process.exit(1);
}

// No retries here, so each failure shows its real status.
const client = new Anthropic({ apiKey: process.env.OPENLUX_API_KEY, baseURL: BASE_URL, maxRetries: 0, timeout: 60_000 });

/** Removes any secret from text before it is printed. */
function redact(s: string): string {
  let out = s;
  for (const k of [process.env.OPENLUX_API_KEY, process.env.SERPER_API_KEY]) {
    if (k) out = out.split(k).join("[redacted]");
  }
  return out.replace(/\s+/g, " ").slice(0, 220);
}

function describe(e: unknown): string {
  if (e instanceof Anthropic.APIError) return redact(`HTTP ${e.status ?? "?"}: ${e.message}`);
  if (e instanceof Error) return redact(`${e.name}: ${e.message}`);
  return redact(String(e));
}

type Row = { feature: string; ok: boolean; detail: string };
const rows: Row[] = [];

async function check(feature: string, fn: () => Promise<string>) {
  process.stdout.write(`… ${feature}\n`);
  try {
    rows.push({ feature, ok: true, detail: redact(await fn()) });
  } catch (e) {
    rows.push({ feature, ok: false, detail: describe(e) });
  }
}

const usage = (u: Anthropic.Usage) => `in=${u.input_tokens} out=${u.output_tokens}`;

async function main() {
  console.log(`OpenLux base URL: ${BASE_URL}\n`);

  await check("1. messages.create (Haiku 5.5)", async () => {
    const r = await client.messages.create({
      model: HAIKU,
      max_tokens: 64,
      messages: [{ role: "user", content: "Reply with the single word: pong" }],
    });
    const text = r.content.find((b) => b.type === "text")?.text ?? "";
    return `stop=${r.stop_reason} model=${r.model} text="${text.trim()}" ${usage(r.usage)}`;
  });

  await check("2. structured outputs (messages.parse + zodOutputFormat)", async () => {
    const Schema = z.object({ city: z.string(), country: z.string() });
    const r = await client.messages.parse({
      model: HAIKU,
      max_tokens: 200,
      messages: [{ role: "user", content: "Capital of France, as city and country." }],
      output_config: { format: zodOutputFormat(Schema) },
    });
    if (!r.parsed_output) throw new Error(`no parsed_output (stop=${r.stop_reason})`);
    return `parsed_output=${JSON.stringify(r.parsed_output)} ${usage(r.usage)}`;
  });

  await check("3. output_config.effort = low", async () => {
    const r = await client.messages.create({
      model: HAIKU,
      max_tokens: 64,
      output_config: { effort: "low" },
      messages: [{ role: "user", content: "Reply with the single word: pong" }],
    });
    return `stop=${r.stop_reason} ${usage(r.usage)}`;
  });

  await check("4. prompt caching (cache_control on system)", async () => {
    // Long enough to pass any model's minimum cacheable prefix (~4,096 tokens).
    const filler = Array.from(
      { length: 400 },
      (_, i) => `Rule ${i + 1}: extract only facts stated in the article text and never guess any value.`,
    ).join("\n");
    const call = () =>
      client.messages.create({
        model: HAIKU,
        max_tokens: 16,
        system: [{ type: "text", text: filler, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: "Reply with: ok" }],
      });
    const a = await call();
    const b = await call();
    const wrote = a.usage.cache_creation_input_tokens ?? 0;
    const read = b.usage.cache_read_input_tokens ?? 0;
    if (read === 0) throw new Error(`no cache read (1st call wrote=${wrote}, input=${a.usage.input_tokens}; 2nd read=0, input=${b.usage.input_tokens})`);
    return `1st wrote=${wrote}; 2nd cache_read_input_tokens=${read}`;
  });

  await check("5. Message Batches API (create, then cancel)", async () => {
    const batch = await client.messages.batches.create({
      requests: [
        {
          custom_id: "openlux-check-1",
          params: { model: HAIKU, max_tokens: 16, messages: [{ role: "user", content: "Reply with: ok" }] },
        },
      ],
    });
    let cancelled = "not cancelled";
    try {
      const c = await client.messages.batches.cancel(batch.id);
      cancelled = `cancel → ${c.processing_status}`;
    } catch (e) {
      cancelled = `cancel failed: ${describe(e)}`;
    }
    return `created status=${batch.processing_status}; ${cancelled}`;
  });

  await check("6. messages.create (Sonnet 5.5)", async () => {
    const r = await client.messages.create({
      model: SONNET,
      max_tokens: 64,
      messages: [{ role: "user", content: "Reply with the single word: pong" }],
    });
    const text = r.content.find((b) => b.type === "text")?.text ?? "";
    return `stop=${r.stop_reason} model=${r.model} text="${text.trim()}" ${usage(r.usage)}`;
  });

  console.log("\n| Feature | Result | Detail |\n|---|---|---|");
  for (const r of rows) console.log(`| ${r.feature} | ${r.ok ? "works" : "FAILS"} | ${r.detail.replace(/\|/g, "/")} |`);
}

main().catch((e) => {
  console.error(describe(e));
  process.exit(1);
});
