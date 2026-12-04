import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { csvCell, parseCsv } from "../src/lib/csv";
import { LABEL_HEADER, labelSheetCsv, normalizeLabel, scoreLabelRows, scoreLabelSheet, type LabelRow } from "../src/lib/labeling";
import { labelRowsFromXlsx, labelSheetXlsx, showValue } from "../src/lib/labeling-xlsx";
import { colName, readXlsxSheet, writeXlsx } from "../src/lib/xlsx";

const row = (id: string, ai: Partial<LabelRow["ai"]> = {}): LabelRow => ({
  item_id: id, state: "OH", source: "serper", url: `https://example.com/a?id=${id}&x=1`, title: `Man & wife <charged>, "${id}"`, suspect: "Jane Doe", suspect_age: "17",
  ai: { crime_type: "murder_for_hire", status: "acquitted_or_dismissed", suspect_interviewed: "unknown", invoked_counsel: "no", charged_as_adult: "unknown", ...ai },
});

describe("xlsx", () => {
  it("writes cells that read back, including escaped text and gaps", () => {
    const buf = writeXlsx([
      { name: "One", rows: [["a & b", null, 3], [], ["x\ny", "<tag>"]] },
      { name: "Two", rows: [[{ v: "link", href: "https://example.com/?a=1&b=2" }]], lists: [{ col: 0, fromRow: 0, toRow: 0, values: ["yes"] }] },
    ]);
    assert.equal(buf.readUInt32LE(0), 0x04034b50, "a zip file");
    assert.deepEqual(readXlsxSheet(buf, "One"), [["a & b", "", "3"], [], ["x\ny", "<tag>"]]);
    assert.deepEqual(readXlsxSheet(buf, "Two"), [["link"]]);
    assert.throws(() => readXlsxSheet(buf, "Three"), /no sheet called "Three"/);
  });

  it("names columns like Excel", () => {
    assert.deepEqual([0, 25, 26, 27, 51, 52].map(colName), ["A", "Z", "AA", "AB", "AZ", "BA"]);
  });
});

describe("label sheet as xlsx", () => {
  const csv = labelSheetCsv([row("1"), row("2", { crime_type: "homicide", status: "sentenced" }), row("3")]);
  const [header, ...body] = parseCsv(csv);

  it("shows plain words to the checker and reads the stored values back", () => {
    assert.equal(showValue("unknown"), "not stated");
    assert.equal(showValue("acquitted_or_dismissed"), "acquitted or dismissed");
    assert.equal(normalizeLabel("suspect_interviewed", "not stated"), "unknown");
    const back = labelRowsFromXlsx(labelSheetXlsx(header, body));
    assert.deepEqual(back.header, LABEL_HEADER);
    assert.deepEqual(back.body, body, "an untouched sheet reads back exactly as the CSV");
  });

  it("scores the same as the CSV, and turns Done into a checked note", () => {
    // Fill answers in the CSV rows, then build the workbook from them (it copies correct_ and notes).
    const filled = body.map((r) => [...r]);
    const c = (k: string) => header.indexOf(k);
    filled[0][c("correct_crime_type")] = "homicide";
    filled[1][c("correct_suspect_interviewed")] = "yes";
    filled[2][c("notes")] = "paywall";
    const fromXlsx = labelRowsFromXlsx(labelSheetXlsx(header, filled));
    const a = scoreLabelRows(fromXlsx.header, fromXlsx.body);
    const b = scoreLabelSheet([header, ...filled].map((r) => r.map(csvCell).join(",")).join("\n"));
    assert.deepEqual(a.perField, b.perField);
    assert.equal(a.answered, 2);
    assert.equal(a.disagreements.length, 2);
    assert.equal(a.checkedRows, 0, "nothing marked done yet");
    assert.equal(fromXlsx.body[2][c("notes")], "paywall");
  });
});
