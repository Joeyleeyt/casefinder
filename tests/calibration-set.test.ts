import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { finishIdentity, type CaseIdentity } from "../src/lib/ai/case-identity";
import { namesMatch, selectCalibrationSet } from "../src/lib/calibration";
import { serperNews } from "../src/lib/collect/serper";
import { lengthToMinutes } from "../src/lib/collect/nexlev";

const base: CaseIdentity = {
  suspect_name: "Jane Doe", suspect_age: 34, charged_as_adult: "unknown", victim_name: "John Doe",
  city: "Tampa", county: null, state: "FL", agency: null, year: 2019, confidence: "high", note: "",
};

describe("case identity", () => {
  it("builds a news query from the suspect and place", () => {
    const c = finishIdentity(base);
    assert.equal(c.case_query, '"Jane Doe" Tampa FL murder');
    assert.equal(c.juvenile_name_withheld, false);
  });

  it("withholds a minor's name unless charged as an adult, and searches by victim instead", () => {
    const c = finishIdentity({ ...base, suspect_age: 16 });
    assert.equal(c.suspect_name, null);
    assert.equal(c.juvenile_name_withheld, true);
    assert.equal(c.case_query, '"John Doe" Tampa FL 2019 murder');
    assert.doesNotMatch(c.case_query, /Jane/);
    const adult = finishIdentity({ ...base, suspect_age: 16, charged_as_adult: "yes" });
    assert.equal(adult.suspect_name, "Jane Doe");
    assert.equal(adult.juvenile_name_withheld, false);
  });

  it("gives no query when nothing identifying was stated", () => {
    const c = finishIdentity({ ...base, suspect_name: null, victim_name: null, city: null, state: null, year: null });
    assert.equal(c.case_query, "");
  });
});

describe("calibration selection", () => {
  const now = new Date("2026-12-01T00:00:00Z");
  const video = (i: number, views: number, minutes = 40, date = "2024-01-01") => ({ video_id: `v${i}`, views, upload_date: date, minutes });

  it("leaves out short and recent videos and ranks by views relative to neighbours", () => {
    const videos = [
      video(0, 1000, 40, "2026-11-20"), // too recent
      video(1, 100, 5), // too short
      video(2, 10_000), video(3, 1000), video(4, 1000), video(5, 100), video(6, 1000), video(7, 1000),
    ];
    const s = selectCalibrationSet(videos, { now, minAgeDays: 90, minMinutes: 20, perGroup: 2, window: 2, rankBy: "relative" });
    assert.deepEqual(s.excluded, { short: 1, recent: 1 });
    assert.equal(s.eligible, 6);
    assert.equal(s.top[0].video_id, "v2");
    assert.equal(s.bottom[0].video_id, "v5");
    assert.equal(s.top.length, 2);
    assert.equal(s.bottom.length, 2);
  });

  it("never puts a video in both groups", () => {
    const videos = [video(0, 5), video(1, 50), video(2, 500)];
    const s = selectCalibrationSet(videos, { now, minAgeDays: 0, minMinutes: 0, perGroup: 50, window: 10, rankBy: "views" });
    assert.equal(s.top.length, 1);
    assert.equal(s.bottom.length, 1);
    assert.equal(s.top[0].video_id, "v2");
    assert.equal(s.bottom[0].video_id, "v0");
  });
});

describe("lengthToMinutes", () => {
  it("parses h:mm:ss and mm:ss", () => {
    assert.equal(lengthToMinutes("1:02:30"), 62.5);
    assert.equal(lengthToMinutes("45:00"), 45);
    assert.equal(lengthToMinutes(""), 0);
    assert.equal(lengthToMinutes("abc"), 0);
  });
});

describe("namesMatch", () => {
  it("tolerates caption misspellings of the last name", () => {
    assert.equal(namesMatch("Megan Danielczyk", "Megan Danielczak"), true);
    assert.equal(namesMatch("Stanley Summer Jr.", "Stanley Sumner"), true);
    assert.equal(namesMatch("David Cillo", "John Smith"), false);
    assert.equal(namesMatch("", "John Smith"), false);
  });
});

describe("serper web search", () => {
  it("reads organic results and names the publisher from the link", async () => {
    let url = "";
    const fetchFn = (async (u: string) => {
      url = u;
      return new Response(JSON.stringify({ organic: [{ title: "Woman sentenced", link: "https://www.wxpr.org/a", snippet: "s" }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const r = await serperNews("q", { apiKey: "k", tbs: null, endpoint: "search", fetchFn });
    assert.ok(url.endsWith("/search"));
    assert.equal(r.length, 1);
    assert.equal(r[0].publisher, "wxpr.org");
  });
});
