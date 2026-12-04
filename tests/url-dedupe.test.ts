import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CollectedItem } from "../src/lib/collect/types";
import { dedupe, normalizeTitle, normalizeUrl, urlHash } from "../src/lib/collect/url";

const item = (url: string, title: string, published_at = "2026-12-01T10:00:00Z", publisher = "Paper"): CollectedItem => ({
  url,
  title,
  publisher,
  published_at,
  source_type: "news",
  collector: "serper",
});

describe("URL normalization", () => {
  it("lowercases the host and drops www, tracking params, fragment, trailing slash and protocol", () => {
    assert.equal(
      normalizeUrl("https://WWW.Example.com/News/Story-1/?utm_source=x&utm_medium=y&id=5&fbclid=abc#top"),
      "example.com/News/Story-1?id=5",
    );
    assert.equal(normalizeUrl("http://example.com/a/"), normalizeUrl("https://www.example.com/a"));
  });

  it("sorts the remaining params, so their order does not matter", () => {
    assert.equal(urlHash("https://x.com/a?b=2&a=1"), urlHash("https://x.com/a?a=1&b=2"));
  });

  it("strips the publisher suffix from titles", () => {
    assert.equal(normalizeTitle("Man sentenced to life - WFLA"), "man sentenced to life");
  });
});

describe("dedupe", () => {
  it("skips URLs already in the store", () => {
    const r = dedupe(
      [item("https://www.a.com/x?utm_campaign=1", "A")],
      [{ url: "https://a.com/x", title: "Old", published_at: "2026-01-01" }],
    );
    assert.equal(r.kept.length, 0);
    assert.equal(r.alreadySeen, 1);
  });

  it("keeps one copy of a syndicated story (same title and date) and logs the others", () => {
    const r = dedupe(
      [
        item("https://a.com/story", "Woman sentenced in husband death - Paper A", "2026-12-01T08:00:00Z", "Paper A"),
        item("https://b.com/story", "Woman sentenced in husband death - Paper B", "2026-12-01T09:30:00Z", "Paper B"),
        item("https://c.com/story", "Woman sentenced in husband death", "2026-11-20T09:30:00Z", "Paper C"),
      ],
      [],
    );
    assert.deepEqual(r.kept.map((k) => k.url), ["https://a.com/story", "https://c.com/story"]);
    assert.equal(r.duplicates.length, 1);
    assert.equal(r.duplicates[0].duplicate_of, "https://a.com/story");
  });

  it("drops the same URL found by two queries without logging a duplicate", () => {
    const r = dedupe([item("https://a.com/x", "A"), item("https://a.com/x#frag", "A")], []);
    assert.equal(r.kept.length, 1);
    assert.equal(r.duplicates.length, 0);
  });

  it("also catches a syndicated copy of a story already stored", () => {
    const r = dedupe(
      [item("https://b.com/s", "Woman sentenced in husband death - Paper B", "2026-12-01T10:00:00Z")],
      [{ url: "https://a.com/s", title: "Woman sentenced in husband death - Paper A", published_at: "2026-12-01T07:00:00Z" }],
    );
    assert.equal(r.kept.length, 0);
    assert.equal(r.duplicates.length, 1);
  });
});
