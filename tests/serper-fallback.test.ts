import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { collectNews } from "../src/lib/collect/news";
import type { FetchFn } from "../src/lib/collect/types";

const RSS = `<?xml version="1.0"?><rss version="2.0"><channel>
<item><title>Woman sentenced for murder of husband - Tampa Bay Times</title>
<link>https://news.google.com/rss/articles/abc?oc=5</link>
<pubDate>Tue, 01 Dec 2026 15:00:00 GMT</pubDate>
<source url="https://www.tampabay.com">Tampa Bay Times</source></item>
</channel></rss>`;

const SERPER_OK = JSON.stringify({
  news: [{ title: "Man charged in killing", link: "https://example.com/a", date: "3 hours ago", source: "Example News", snippet: "Police said" }],
});

/** A fake fetch that records every call and answers Serper with `serper`. */
function fakeFetch(serper: () => Response | Promise<Response>) {
  const calls: string[] = [];
  const fn: FetchFn = async (url) => {
    calls.push(url);
    if (url.startsWith("https://google.serper.dev/")) return serper();
    if (url.startsWith("https://news.google.com/rss/search")) return new Response(RSS, { status: 200 });
    throw new Error(`unexpected fetch ${url}`);
  };
  return { fn, calls };
}

const opts = (fetchFn: FetchFn) => ({
  queries: [
    { text: "murder sentenced", group: "precise" as const },
    { text: "charged murder wife", group: "precise" as const },
  ],
  states: ["FL"],
  maxSerperCalls: 40,
  serperApiKey: "test-key",
  fetchFn,
  now: new Date("2026-12-02T12:00:00Z"),
});

describe("Serper → Google News RSS fallback", () => {
  it("uses Serper while it works", async () => {
    const f = fakeFetch(() => new Response(SERPER_OK, { status: 200 }));
    const r = await collectNews(opts(f.fn));
    assert.equal(r.usedRss, false);
    assert.equal(r.serperCalls, 2);
    assert.equal(r.items.length, 2);
    assert.equal(r.items[0].collector, "serper");
    assert.equal(r.items[0].state, "FL");
    assert.equal(r.items[0].published_at, "2026-12-02T09:00:00.000Z");
    assert.ok(!f.calls.some((u) => u.includes("news.google.com")));
  });

  it("switches to RSS for the rest of the run when Serper fails with an auth/credit error", async () => {
    const f = fakeFetch(() => new Response(JSON.stringify({ message: "Not enough credits" }), { status: 403 }));
    const r = await collectNews(opts(f.fn));
    assert.equal(r.usedRss, true);
    assert.equal(r.serperCalls, 1, "Serper is not called again after it failed");
    assert.equal(r.items.length, 2, "both queries were answered from RSS");
    assert.ok(r.items.every((i) => i.collector === "rss"));
    assert.equal(r.items[0].title, "Woman sentenced for murder of husband");
    assert.equal(r.items[0].publisher, "Tampa Bay Times");
    assert.ok(r.notes.includes("Serper failed (403), using Google News RSS"));
  });

  it("falls back on 429, 5xx and network errors too", async () => {
    for (const make of [
      () => new Response("slow down", { status: 429 }),
      () => new Response("oops", { status: 502 }),
      () => Promise.reject(new TypeError("fetch failed")),
    ]) {
      const r = await collectNews(opts(fakeFetch(make).fn));
      assert.equal(r.usedRss, true);
      assert.equal(r.items.length, 2);
    }
  });

  it("does not fall back on a 400 (bad query): it skips that query", async () => {
    const r = await collectNews(opts(fakeFetch(() => new Response("bad", { status: 400 })).fn));
    assert.equal(r.usedRss, false);
    assert.equal(r.items.length, 0);
    assert.equal(r.notes.length, 2);
  });

  it("never makes more Serper calls than the cap", async () => {
    const f = fakeFetch(() => new Response(SERPER_OK, { status: 200 }));
    const r = await collectNews({ ...opts(f.fn), maxSerperCalls: 1 });
    assert.equal(r.serperCalls, 1);
    assert.equal(f.calls.length, 1);
    assert.ok(r.notes.some((n) => n.includes("cap reached")));
  });
});
