import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cronAuthorized, cronRequest, scheduleHour } from "../src/lib/jobs/cron";
import { JOB_FINISHED, JOB_STARTED, STALE_AFTER_MS, lockHolder, minGapMs, nextMondayRun, recentRun } from "../src/lib/jobs/lock";
import { TIME_LIMIT_REASON, analyzeItems, type PipelineInput } from "../src/lib/pipeline/run";
import type { AuditEntry } from "../src/lib/types";

const SECRET = "a-long-enough-cron-secret";
const T0 = Date.parse("2026-12-07T10:00:00Z");
const at = (ms: number) => new Date(T0 + ms).toISOString();
const started = (ms: number, token: string, job = "collect", dry = false): AuditEntry => ({ at: at(ms), actor: "system", action: JOB_STARTED, detail: { job, token, dry } });
const finished = (ms: number, token: string, ok = true, job = "collect", dry = false): AuditEntry => ({ at: at(ms), actor: "system", action: JOB_FINISHED, detail: { job, token, ok, dry } });

describe("cron secret", () => {
  it("accepts only the exact Bearer secret", () => {
    assert.equal(cronAuthorized(`Bearer ${SECRET}`, SECRET), true);
    assert.equal(cronAuthorized(`Bearer ${SECRET}x`, SECRET), false);
    assert.equal(cronAuthorized(SECRET, SECRET), false);
    assert.equal(cronAuthorized(null, SECRET), false);
  });

  it("refuses everything when the secret is missing or too short", () => {
    assert.equal(cronAuthorized("Bearer ", ""), false);
    assert.equal(cronAuthorized("Bearer undefined", undefined), false);
    assert.equal(cronAuthorized("Bearer short", "short"), false);
  });
});

describe("Amsterdam schedule", () => {
  const SECRET_ENV = { authorization: `Bearer ${SECRET}` };
  const call = (path: string, now: Date) => {
    process.env.CRON_SECRET = SECRET;
    return cronRequest(new Request(`http://x${path}`, { headers: SECRET_ENV }), now);
  };

  it("reads the Amsterdam hour in winter (UTC+1) and summer (UTC+2)", () => {
    assert.equal(scheduleHour(new Date("2026-01-12T05:00:00Z")), 6);
    assert.equal(scheduleHour(new Date("2026-07-13T04:00:00Z")), 6);
    assert.equal(scheduleHour(new Date("2026-12-07T23:30:00Z")), 0);
  });

  it("exactly one of the two UTC slots runs the job, all year", () => {
    for (const [day, runs] of [["2026-01-12", "05"], ["2026-07-13", "04"]] as const) {
      const at4 = call("/api/cron/collect?hour=6", new Date(`${day}T04:00:10Z`));
      const at5 = call("/api/cron/collect?hour=6", new Date(`${day}T05:00:10Z`));
      assert.equal(at4.ok, runs === "04", `${day} 04:00 UTC`);
      assert.equal(at5.ok, runs === "05", `${day} 05:00 UTC`);
    }
  });

  it("calls without ?hour (by hand) always run; the secret is still checked first", () => {
    assert.equal(call("/api/cron/digest?dry=1", new Date("2026-01-12T13:00:00Z")).ok, true);
    process.env.CRON_SECRET = SECRET;
    const r = cronRequest(new Request("http://x/api/cron/digest?hour=8"), new Date("2026-01-12T07:00:00Z"));
    assert.equal(r.ok === false && r.response.status, 401);
  });
});

describe("job lock", () => {
  it("the earliest unfinished run holds the job; finished or stale runs do not", () => {
    assert.equal(lockHolder([], "collect", T0), null);
    assert.equal(lockHolder([started(0, "a"), started(10, "b")], "collect", T0 + 1000), "a");
    assert.equal(lockHolder([started(0, "a"), finished(5, "a"), started(10, "b")], "collect", T0 + 1000), "b");
    assert.equal(lockHolder([started(0, "a")], "collect", T0 + STALE_AFTER_MS + 1), null);
    assert.equal(lockHolder([started(0, "a", "digest")], "collect", T0 + 1000), null, "other jobs do not count");
  });

  it("a duplicate call soon after a successful real run is skipped; dry and failed runs do not count", () => {
    assert.equal(recentRun([started(0, "a"), finished(60_000, "a")], "collect", T0 + 3_600_000), at(60_000));
    assert.equal(recentRun([finished(0, "a")], "collect", T0 + 7 * 3_600_000), null, "collect gap is 6 hours");
    assert.equal(recentRun([finished(0, "a", false)], "collect", T0 + 1000), null);
    assert.equal(recentRun([finished(0, "a", true, "collect", true)], "collect", T0 + 1000), null);
    assert.equal(recentRun([finished(0, "a", true, "digest")], "digest", T0 + 2 * 86_400_000), at(0), "digest skipped 2 days later");
  });

  it("re-check and digest run every other Monday: skipped one week after a run, run two weeks after", () => {
    for (const job of ["recheck", "digest"] as const) {
      const done = [finished(0, "a", true, job)];
      assert.equal(minGapMs(job), 240 * 3_600_000, "config/ai.json cron_min_gap_hours");
      assert.equal(recentRun(done, job, T0 + 7 * 86_400_000 - 600_000), at(0), `${job}: next Monday is skipped`);
      assert.equal(recentRun(done, job, T0 + 14 * 86_400_000 - 600_000), null, `${job}: the Monday after runs`);
      assert.equal(recentRun([finished(0, "a", false, job)], job, T0 + 7 * 86_400_000), null, `${job}: a failed run is retried next Monday`);
    }
  });

  it("the Watchlist shows the Monday the re-check will next run", () => {
    const gap = 240 * 3_600_000;
    const tz = "Europe/Amsterdam";
    // Last ran Monday 7 Dec 2026 at 08:10 Amsterdam: not Mon 14 Dec, but Mon 21 Dec.
    assert.equal(nextMondayRun("2026-12-07T07:10:00Z", new Date("2026-12-07T09:00:00Z"), gap, tz), "2026-12-21");
    assert.equal(nextMondayRun("2026-12-07T07:10:00Z", new Date("2026-12-15T09:00:00Z"), gap, tz), "2026-12-21");
    // On the due Monday itself, before or after the run, the answer stays right.
    assert.equal(nextMondayRun("2026-12-07T07:10:00Z", new Date("2026-12-21T05:00:00Z"), gap, tz), "2026-12-21");
    assert.equal(nextMondayRun("2026-12-21T06:10:00Z", new Date("2026-12-21T09:00:00Z"), gap, tz), "2027-01-04");
    // Never ran: the coming Monday. A missed Monday (failed run): the next one.
    assert.equal(nextMondayRun(null, new Date("2026-12-09T09:00:00Z"), gap, tz), "2026-12-14");
    assert.equal(nextMondayRun("2026-12-07T07:10:00Z", new Date("2026-12-22T09:00:00Z"), gap, tz), "2026-12-28");
  });
});

describe("run time limit", () => {
  it("items not started by the deadline are not sent to AI and are not saved", async () => {
    const TEXT = "Jane Doe was sentenced to life for the murder of her husband. She told detectives an intruder did it.";
    const input = (id: string): PipelineInput => ({
      item: { id, url: `https://example.com/${id}`, title: id, publisher: "Paper", published_at: "2026-12-01", source_type: "news", state: "FL", collector: "serper" },
      text: TEXT,
    });
    let clock = 0;
    let calls = 0;
    const out = await analyzeItems(
      { items: [] },
      [input("a"), input("b"), input("c")],
      {
        relevance: async () => {
          calls++;
          clock += 100; // each item takes 100 ms
          return { relevant: false, reason: "no" };
        },
        extract: async () => ({ facts: {}, evidence: [] }),
      },
      { deadline: 150, now: () => clock },
    );
    assert.deepEqual(out.map((a) => a.analysis.kind), ["dropped_relevance", "dropped_relevance", "ai_error"]);
    assert.equal(calls, 2);
    assert.equal(out[2].analysis.kind === "ai_error" && out[2].analysis.reason, TIME_LIMIT_REASON);
  });
});
