import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cleanName, configuredPasscode, createSessionValue, passcodeMatches, readSessionValue, safeNext, SESSION_DAYS } from "../src/lib/auth";

describe("team passcode sign-in", () => {
  const pass = "correct horse battery";

  it("accepts only the configured passcode", async () => {
    assert.equal(await passcodeMatches("correct horse battery", pass), true);
    assert.equal(await passcodeMatches("  correct horse battery ", pass), true);
    assert.equal(await passcodeMatches("wrong", pass), false);
    assert.equal(configuredPasscode({ APP_PASSCODE: "  " }), null);
    assert.equal(configuredPasscode({}), null);
    assert.equal(configuredPasscode({ APP_PASSCODE: " x1 " }), "x1");
  });

  it("reads back a session it signed, with the name", async () => {
    const now = Date.UTC(2026, 11, 4);
    const v = await createSessionValue("  Derek   C. | test ", pass, now);
    assert.deepEqual(await readSessionValue(v, pass, now + 1000), { name: "Derek C. | test", issuedAt: now });
  });

  it("rejects tampered, expired, missing and old-passcode sessions", async () => {
    const now = Date.UTC(2026, 11, 4);
    const v = await createSessionValue("Derek", pass, now);
    const [, iat, sig] = v.split("|");
    assert.equal(await readSessionValue(`Admin|${iat}|${sig}`, pass, now), null);
    assert.equal(await readSessionValue(v, "new passcode", now), null);
    assert.equal(await readSessionValue(v, pass, now + (SESSION_DAYS + 1) * 86_400_000), null);
    assert.equal(await readSessionValue(v, null, now), null);
    assert.equal(await readSessionValue(undefined, pass, now), null);
    assert.equal(await readSessionValue("garbage", pass, now), null);
  });

  it("only redirects to paths on this site after sign-in", () => {
    assert.equal(safeNext("/cases/case-062?x=1"), "/cases/case-062?x=1");
    assert.equal(safeNext("//evil.example"), "/ready");
    assert.equal(safeNext("/\\evil.example"), "/ready");
    assert.equal(safeNext("https://evil.example"), "/ready");
    assert.equal(safeNext("/login"), "/ready");
    assert.equal(safeNext(null), "/ready");
    assert.equal(cleanName("x".repeat(60)).length, 40);
  });
});
