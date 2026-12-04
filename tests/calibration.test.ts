import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { auc, median, parseCalibrationCsv, queryFromTitle } from "../src/lib/calibration";

describe("calibration helpers", () => {
  it("median and AUC", () => {
    assert.equal(median([3, 1, 2]), 2);
    assert.equal(median([4, 1, 2, 3]), 2.5);
    assert.equal(auc([80, 70], [10, 20]), 1);
    assert.equal(auc([10], [10]), 0.5);
    assert.equal(auc([10, 90], [50]), 0.5);
  });

  it("splits by views when there is no group column", () => {
    const v = parseCalibrationCsv('video_id,title,views,upload_date,length\na,"Wife, 34, interview",1000,2024-01-01,50:00\nb,Other,10,2024-01-01,40:00\n');
    assert.deepEqual(v.map((x) => [x.video_id, x.group]), [["a", "top"], ["b", "bottom"]]);
    assert.equal(v[0].title, "Wife, 34, interview");
  });

  it("builds a news query from a video title", () => {
    assert.equal(queryFromTitle("Wife Claims Intruder Killed Husband | Full Interrogation"), "Wife Claims Intruder Killed Husband murder");
  });
});
