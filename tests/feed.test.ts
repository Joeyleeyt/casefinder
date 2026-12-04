import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { feedLinksIn, looksLikeFeed, parseFeed } from "../src/lib/collect/feed";
import { collectAgencyFeeds } from "../src/lib/collect/agency-feeds";

describe("feed discovery", () => {
  it("finds RSS and Atom links a page advertises, resolved against the page", () => {
    const html = `<head>
      <link rel="stylesheet" href="/x.css">
      <link rel="alternate" type="application/rss+xml" title="News" href="/news/feed/">
      <LINK REL="alternate" TYPE="application/atom+xml" HREF="https://other.example/atom.xml?a=1&amp;b=2">
      <link rel="alternate" type="text/html" href="/es/">
      <link rel="alternate" type="application/rss+xml" href="/news/feed/">
    </head>`;
    assert.deepEqual(feedLinksIn(html, "https://police.example.gov/news/"), [
      "https://police.example.gov/news/feed/",
      "https://other.example/atom.xml?a=1&b=2",
    ]);
  });

  it("reads a police release feed as police items", async () => {
    const xml = `<?xml version="1.0"?><rss><channel>
      <item><title>Arrest made in homicide on Main St</title><link>https://police.example.gov/r/1</link>
        <pubDate>Tue, 01 Dec 2026 10:00:00 GMT</pubDate><description>Detectives arrested Jane Doe for murder.</description></item>
      <item><title>Old release</title><link>https://police.example.gov/r/0</link><pubDate>Mon, 01 Jan 2024 10:00:00 GMT</pubDate></item>
    </channel></rss>`;
    assert.ok(looksLikeFeed(xml));
    assert.equal(parseFeed(xml).length, 2);
    const r = await collectAgencyFeeds(
      [{ name: "Example PD", state: "WA", type: "police", homepage: "https://police.example.gov/", feed_url: "https://police.example.gov/feed/", feed_kind: "rss" }],
      { maxAgeDays: 14, fetchFn: async () => new Response(xml, { status: 200 }), now: new Date("2026-12-04T00:00:00Z") },
    );
    assert.deepEqual(r.items.map((i) => [i.title, i.source_type, i.state, i.collector]), [["Arrest made in homicide on Main St", "police", "WA", "agency"]]);
  });
});
