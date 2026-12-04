import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { announcedIds, digestCases, digestHtml, lastDigestAt } from "../src/lib/digest";
import { escapeHtml, sendTelegram, splitMessage, TelegramError } from "../src/lib/notify/telegram";
import { evaluateCase } from "../src/lib/pipeline/evaluate";
import { newCaseFromItem } from "../src/lib/pipeline/merge";
import type { AuditEntry, EvaluatedCase, Item, ListName } from "../src/lib/types";
import { facts, suspect } from "./helpers";

const item = (id: string): Item => ({ id, url: `https://e.x/${id}`, title: id, publisher: "p", published_at: "2026-11-01", source_type: "news", state: "FL", excerpt: "" });
const mk = (id: string, score: number, list: ListName, hook = `Hook for ${id}`): EvaluatedCase => ({
  ...evaluateCase(newCaseFromItem(id, facts({ suspects: [suspect()], state: "FL" }), [], item(`itm-${id}`))),
  score,
  list,
  hook,
});
const sent = (ids: string[], at = "2026-11-30T08:00:00Z"): AuditEntry => ({ at, actor: "system", action: "digest_sent", detail: { case_ids: ids } });
const merge = (into: string, from: string): AuditEntry => ({ at: "2026-12-01", actor: "system", action: "merge", case_id: into, detail: { merged_from: [from] } });

describe("digest: which cases", () => {
  const cases = [mk("c1", 72, "ready"), mk("c2", 60, "ready"), mk("c3", 59, "ready"), mk("c4", 90, "watchlist"), mk("c5", 85, "ready")];

  it("lists Ready cases at or above the threshold, highest score first", () => {
    assert.deepEqual(digestCases(cases, [], 60).map((c) => c.record.id), ["c5", "c1", "c2"]);
  });
  it("skips cases an earlier digest listed, and the cases they were merged into", () => {
    const log = [sent(["c5", "c-old"]), merge("c1", "c-old")];
    assert.deepEqual(digestCases(cases, log, 60).map((c) => c.record.id), ["c2"]);
    assert.ok(announcedIds(log).has("c1"));
    assert.equal(lastDigestAt(log), "2026-11-30T08:00:00Z");
    assert.equal(lastDigestAt([]), null);
  });
});

describe("digest: message", () => {
  it("shows score, suspect, place, then hook and link per case, with HTML escaped", () => {
    const c = mk("c1", 72, "ready", "Mom <3 & kids");
    c.facts = { ...c.facts, city: "Akron", status: "sentenced" };
    const html = digestHtml([c, mk("c2", 40, "ready")], { appUrl: "https://cf.example/", minScore: 60, since: "2026-11-30T08:00:00Z" });
    assert.match(html, /2 new Ready cases scoring 60\+ \(since Nov 30, 2026\)\n\n1\. /);
    assert.ok(html.includes(`1. <b>72</b> · <b>Jane Doe</b> · Akron, FL\nMom &lt;3 &amp; kids <a href="https://cf.example/cases/c1">Open</a>\n\n2. `));
  });
  it("labels a suspect who is not convicted as Accused", () => {
    const c = mk("c1", 72, "ready");
    c.facts = { ...c.facts, status: "trial" };
    assert.match(digestHtml([c], { appUrl: "http://x", minScore: 30, since: null }), /<b>Accused: Jane Doe<\/b> · FL/);
  });
  it("says so when nothing is new", () => {
    assert.match(digestHtml([], { appUrl: "http://localhost:3000", minScore: 60, since: null }), /no new Ready cases scoring 60\+ \(first digest\)/);
  });
});

describe("telegram", () => {
  it("escapes HTML and splits long messages at line breaks", () => {
    assert.equal(escapeHtml(`a<b>&"c"`), "a&lt;b&gt;&amp;&quot;c&quot;");
    const parts = splitMessage(["aaaa", "bbbb", "cccc"].join("\n"), 9);
    assert.deepEqual(parts, ["aaaa\nbbbb", "cccc"]);
    assert.ok(splitMessage("x".repeat(20), 9).every((p) => p.length <= 9));
    // keeps a case's two lines together, splitting between cases
    assert.deepEqual(splitMessage("1. a\nhook1\n\n2. b\nhook2", 14), ["1. a\nhook1", "2. b\nhook2"]);
  });

  it("posts HTML to sendMessage and never puts the token in an error", async () => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    const ok: typeof fetch = async (url, init) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
    };
    assert.equal(await sendTelegram({ token: "SECRET123", chatId: "-100", html: "<b>hi</b>", fetchFn: ok }), 1);
    assert.equal(calls[0].url, "https://api.telegram.org/botSECRET123/sendMessage");
    assert.equal(calls[0].body.parse_mode, "HTML");
    assert.equal(calls[0].body.chat_id, "-100");

    const bad: typeof fetch = async () => new Response(JSON.stringify({ ok: false, description: "Bad Request: chat not found" }), { status: 400 });
    await assert.rejects(sendTelegram({ token: "SECRET123", chatId: "-1", html: "x", fetchFn: bad }), (e: unknown) => {
      assert.ok(e instanceof TelegramError);
      assert.match(e.message, /wrong chat ID/);
      assert.doesNotMatch(e.message, /SECRET123/);
      return true;
    });
    const down: typeof fetch = async () => { throw new TypeError("fetch failed https://api.telegram.org/botSECRET123/sendMessage"); };
    await assert.rejects(sendTelegram({ token: "SECRET123", chatId: "-1", html: "x", fetchFn: down }), (e: unknown) => !String((e as Error).message).includes("SECRET123"));
  });
});
