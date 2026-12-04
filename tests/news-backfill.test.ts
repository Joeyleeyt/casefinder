// Query order, the call cap, backfill paging and the --since window (mocked Serper, no real calls).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { collectNews, tbsForDays } from "../src/lib/collect/news";
import type { FetchFn } from "../src/lib/collect/types";

const NOW = new Date("2026-12-03T12:00:00Z");

/** Fake Serper: `results(q, page)` decides how many results a call returns; every request body is recorded. */
function fakeSerper(results: (q: string, page: number) => { n: number; date?: string }) {
  const bodies: { q: string; tbs?: string; page?: number }[] = [];
  const fn: FetchFn = async (url, init) => {
    assert.ok(url.startsWith("https://google.serper.dev/news"), `unexpected fetch ${url}`);
    const body = JSON.parse(String(init?.body)) as { q: string; tbs?: string; page?: number };
    bodies.push(body);
    const page = body.page ?? 1;
    const r = results(body.q, page);
    const news = Array.from({ length: r.n }, (_, i) => ({
      title: `${body.q} p${page} #${i}`,
      link: `https://example.com/${encodeURIComponent(body.q)}/${page}/${i}`,
      date: r.date ?? "2 days ago",
      source: "Example",
    }));
    return new Response(JSON.stringify({ news }), { status: 200 });
  };
  return { fn, bodies };
}

const queries = [
  { text: "precise one", group: "precise" as const },
  { text: "broad one", group: "broad" as const },
  { text: "broad two", group: "broad" as const },
];

describe("news collection order and cap", () => {
  it("runs broad queries first, query by query across all states", async () => {
    const s = fakeSerper(() => ({ n: 3 }));
    const r = await collectNews({ queries, states: ["FL", "TX"], maxSerperCalls: 40, serperApiKey: "k", fetchFn: s.fn, now: NOW });
    assert.deepEqual(
      s.bodies.map((b) => b.q),
      ["broad one Florida", "broad one Texas", "broad two Florida", "broad two Texas", "precise one Florida", "precise one Texas"],
    );
    assert.equal(r.items[0].query, "broad one");
    assert.equal(r.items[0].query_group, "broad");
    assert.equal(r.byQuery["precise one"], 6);
    assert.ok(s.bodies.every((b) => b.tbs === "qdr:d" && b.page === undefined), "daily run: past day, page 1 only");
  });

  it("the cap cuts the last queries, not whole states", async () => {
    const s = fakeSerper(() => ({ n: 10 }));
    const r = await collectNews({ queries, states: ["FL", "TX"], maxSerperCalls: 4, serperApiKey: "k", fetchFn: s.fn, now: NOW });
    assert.equal(r.serperCalls, 4);
    assert.ok(s.bodies.some((b) => b.q.endsWith("Texas")));
    assert.ok(!s.bodies.some((b) => b.q.startsWith("precise")));
    assert.ok(r.notes.some((n) => n.includes("cap reached") && n.includes("2 query/state")));
  });
});

describe("--since backfill", () => {
  it("maps days to a Serper time window", () => {
    assert.equal(tbsForDays(1), "qdr:d");
    assert.equal(tbsForDays(7), "qdr:w");
    assert.equal(tbsForDays(30), "qdr:m");
    assert.equal(tbsForDays(90), "qdr:y");
  });

  it("fetches extra pages only for full pages, within the cap", async () => {
    // "broad one" has 10 + 10 + 4 results; the others return short first pages.
    const s = fakeSerper((q, page) => ({ n: q.startsWith("broad one") ? [10, 10, 4][page - 1] ?? 0 : 5 }));
    const r = await collectNews({ queries, states: ["FL"], maxSerperCalls: 150, maxPages: 3, sinceDays: 30, serperApiKey: "k", fetchFn: s.fn, now: NOW });
    assert.ok(s.bodies.every((b) => b.tbs === "qdr:m"));
    assert.deepEqual(
      s.bodies.map((b) => `${b.q}#${b.page ?? 1}`),
      ["broad one Florida#1", "broad two Florida#1", "precise one Florida#1", "broad one Florida#2", "broad one Florida#3"],
    );
    assert.equal(r.items.length, 10 + 10 + 4 + 5 + 5);
  });

  it("page requests count towards the cap", async () => {
    const s = fakeSerper(() => ({ n: 10 }));
    const r = await collectNews({ queries, states: ["FL"], maxSerperCalls: 4, maxPages: 3, sinceDays: 30, serperApiKey: "k", fetchFn: s.fn, now: NOW });
    assert.equal(r.serperCalls, 4);
    assert.equal(s.bodies.length, 4);
  });

  it("drops results older than the window (tbs windows are coarse)", async () => {
    const s = fakeSerper((q) => ({ n: 2, date: q.startsWith("broad one") ? "3 weeks ago" : "2 days ago" }));
    const r = await collectNews({ queries, states: ["FL"], maxSerperCalls: 10, sinceDays: 7, serperApiKey: "k", fetchFn: s.fn, now: NOW });
    assert.ok(s.bodies.every((b) => b.tbs === "qdr:w"));
    assert.ok(r.items.every((i) => i.query !== "broad one"));
    assert.ok(r.notes.some((n) => n.includes("older than 7 days")));
  });
});
