// runPipeline with fake AI steps: what is stored for each outcome.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AiUnavailableError, NeedsReviewError } from "../src/lib/ai/client";
import { runPipeline, type Extractor, type PipelineInput, type RelevanceFilter } from "../src/lib/pipeline/run";
import { dedupe, redactedUrl } from "../src/lib/collect/url";
import { emptyStore } from "../src/lib/store";
import { facts, suspect } from "./helpers";

const TEXT = "Jane Doe was sentenced to life for the murder of her husband. She told detectives an intruder did it.";
const input = (id: string, text = TEXT, extra: Partial<PipelineInput> = {}): PipelineInput => ({
  item: { id, url: `https://example.com/${id}`, title: `Story ${id}`, publisher: "Paper", published_at: "2026-12-01", source_type: "news", state: "FL", collector: "serper" },
  text,
  ...extra,
});
const errors = { isNeedsReview: (e: unknown) => e instanceof NeedsReviewError, isUnavailable: (e: unknown) => e instanceof AiUnavailableError };
const relevant: RelevanceFilter = async () => ({ relevant: true, reason: "yes" });

describe("pipeline outcomes", () => {
  it("keeps needs_review items, does not store AI errors, skips AI for text-unavailable items", async () => {
    const store = emptyStore();
    let aiCalls = 0;
    const extract: Extractor = async (item) => {
      aiCalls++;
      if (item.id === "itm-review") throw new NeedsReviewError("cut off");
      throw new Error("HTTP 500: upstream");
    };
    const run = await runPipeline(
      store,
      [input("itm-review"), input("itm-error"), input("itm-notext", "Murder suspect charged", { text_unavailable: "blocked_403" })],
      { relevance: async (i) => (aiCalls++, relevant(i, "")), extract },
      { errors, mode: "live" },
    );
    const outcome = (id: string) => run.log.find((e) => e.item_id === id)?.outcome;
    assert.equal(outcome("itm-review"), "needs_review");
    assert.equal(outcome("itm-error"), "ai_error");
    assert.equal(outcome("itm-notext"), "text_unavailable");
    assert.deepEqual(store.items.map((i) => i.id).sort(), ["itm-notext", "itm-review"]);
    assert.equal(store.items.find((i) => i.id === "itm-review")?.needs_review, "cut off");
    assert.equal(aiCalls, 4, "2 relevance + 2 extract; none for the text-unavailable item");
  });

  it("stops calling the AI after it becomes unavailable, and saves none of those items", async () => {
    const store = emptyStore();
    let calls = 0;
    const relevance: RelevanceFilter = async () => {
      calls++;
      throw new AiUnavailableError("HTTP 403: user quota is not enough");
    };
    const run = await runPipeline(store, [input("itm-a"), input("itm-b"), input("itm-c")], { relevance, extract: async () => ({ facts: {}, evidence: [] }) }, { errors, mode: "live" });
    assert.equal(calls, 1);
    assert.ok(run.log.every((e) => e.outcome === "ai_error"));
    assert.equal(store.items.length, 0);
  });

  it("drops juvenile cases without storing the name, and never stores the full text", async () => {
    const store = emptyStore();
    const extract: Extractor = async () => ({
      facts: facts({ suspects: [suspect({ name: "Minor Name", age: 15 })], juvenile_court: "yes", state: "FL" }),
      evidence: [{ field: "juvenile_court", quote: "Jane Doe was sentenced", confidence: "high" }],
    });
    const run = await runPipeline(store, [input("itm-juv")], { relevance: relevant, extract }, { errors, mode: "live" });
    assert.equal(run.log[0].outcome, "dropped_gate_juvenile");
    const saved = JSON.stringify(store);
    assert.ok(!saved.includes("Minor Name"));
    assert.ok(!saved.includes("an intruder did it"), "full article text is not stored");
    assert.equal(store.cases.length, 0);
  });

  it("redacts un-extracted items that mention a juvenile (title, excerpt and link), keeping a link hash", async () => {
    const store = emptyStore();
    const run = await runPipeline(
      store,
      [input("itm-j", "Juvenile Kid Name sentenced for the murder of a neighbor", { text_unavailable: "paywall_402" })],
      { relevance: relevant, extract: async () => ({ facts: {}, evidence: [] }) },
      { errors, mode: "live" },
    );
    assert.equal(run.log[0].outcome, "text_unavailable");
    assert.ok(!JSON.stringify(store).includes("Kid Name"));
    assert.equal(store.items[0].url, redactedUrl("https://example.com/itm-j"));
    // The same article is still recognised as already stored.
    const again = dedupe([{ url: "https://example.com/itm-j", title: "x", publisher: "p", published_at: "2026-12-01", source_type: "news", collector: "serper" }], store.items);
    assert.equal(again.alreadySeen, 1);
  });

  it("keeps no readable link for juvenile-court and acquitted items", async () => {
    const store = emptyStore();
    const juvenile: Extractor = async (item) => ({
      facts: item.id === "itm-juv2"
        ? facts({ suspects: [suspect({ name: "Minor Name", age: 15 })], juvenile_court: "yes", state: "FL" })
        : facts({ suspects: [suspect({ name: "Freed Person" })], status: "acquitted_or_dismissed", state: "FL" }),
      evidence: [
        { field: "juvenile_court", quote: "Jane Doe was sentenced", confidence: "high" },
        { field: "status", quote: "Jane Doe was sentenced", confidence: "high" },
      ],
    });
    await runPipeline(
      store,
      [input("itm-juv2"), input("itm-acq")].map((x) => ({ ...x, item: { ...x.item, url: `https://news.example/${x.item.id === "itm-juv2" ? "minor-name" : "freed-person"}-story` } })),
      { relevance: relevant, extract: juvenile },
      { errors, mode: "live" },
    );
    const saved = JSON.stringify(store);
    assert.ok(!saved.includes("minor-name") && !saved.includes("freed-person"), "the URL slug is not stored");
    assert.ok(store.items.every((i) => i.url.startsWith("redacted:")));
  });

  it("creates a case with verified quotes and logs the extraction", async () => {
    const store = emptyStore();
    const extract: Extractor = async () => ({
      facts: facts({ suspects: [suspect()], crime_type: "homicide", status: "sentenced", state: "FL" }),
      evidence: [
        { field: "crime_type", quote: "for the murder of her husband", confidence: "high" },
        { field: "status", quote: "was sentenced to life", confidence: "high" },
      ],
    });
    const run = await runPipeline(store, [input("itm-ok")], { relevance: relevant, extract }, { errors, mode: "live" });
    assert.equal(run.log[0].outcome, "new_case");
    assert.equal(store.cases.length, 1);
    assert.equal(store.cases[0].facts.status, "sentenced");
    assert.ok(store.audit_log.some((a) => a.action === "extraction"));
    assert.ok(store.items[0].excerpt.length <= 220);
  });
});
