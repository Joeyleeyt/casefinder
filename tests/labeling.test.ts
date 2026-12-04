import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LABEL_HEADER, labelSheetCsv, normalizeLabel, scoreLabelSheet, type LabelRow } from "../src/lib/labeling";

const row = (id: string, ai: Partial<LabelRow["ai"]> = {}): LabelRow => ({
  item_id: id, state: "FL", source: "serper", url: `https://example.com/${id}`, title: `Title, "${id}"`, suspect: "Jane Doe", suspect_age: "34",
  ai: { crime_type: "homicide", status: "sentenced", suspect_interviewed: "yes", invoked_counsel: "unknown", charged_as_adult: "unknown", ...ai },
});

/** Fills correct_ cells: answers[rowIndex][field] = value. */
function fill(csv: string, answers: Record<number, Record<string, string>>): string {
  const lines = csv.trimEnd().split("\n");
  const header = lines[0].split(",");
  // Rows contain a quoted title with a comma, so rebuild them from the CSV writer instead of splitting.
  return [lines[0], ...lines.slice(1).map((line, i) => {
    const cells = line.match(/("([^"]|"")*"|[^,]*)(,|$)/g)!.map((c) => c.replace(/,$/, "")).slice(0, header.length);
    for (const [field, v] of Object.entries(answers[i] ?? {})) cells[header.indexOf(`correct_${field}`)] = v;
    return cells.join(",");
  })].join("\n");
}

describe("label sheet", () => {
  it("writes the expected columns with empty correct_ cells", () => {
    const csv = labelSheetCsv([row("a")]);
    assert.equal(csv.split("\n")[0], LABEL_HEADER.join(","));
    const s = scoreLabelSheet(csv);
    assert.equal(s.rows, 1);
    assert.equal(s.answered, 0);
    assert.equal(s.overall.agree, 5, "empty correct_ cells count as agreement");
  });

  it("scores disagreements per field and accepts natural spellings", () => {
    const csv = fill(labelSheetCsv([row("a"), row("b"), row("c", { status: "trial" })]), {
      0: { status: "Appeal pending", crime_type: "homicide" },
      1: { suspect_interviewed: "unknown" },
      2: { crime_type: "maybe" },
    });
    const s = scoreLabelSheet(csv);
    assert.equal(s.answered, 4);
    assert.deepEqual(s.perField.status, { agree: 2, total: 3 });
    assert.deepEqual(s.perField.crime_type, { agree: 2, total: 2 }, "the unreadable value is not counted");
    assert.deepEqual(s.perField.suspect_interviewed, { agree: 2, total: 3 });
    assert.equal(s.invalid.length, 1);
    assert.deepEqual(
      s.disagreements.map((d) => `${d.item_id}:${d.field}:${d.ai}->${d.person}`).sort(),
      ["a:status:sentenced->appeal_pending", "b:suspect_interviewed:yes->unknown"],
    );
  });

  it("normalizes label spellings", () => {
    assert.equal(normalizeLabel("crime_type", "Attempted murder"), "attempted_murder");
    assert.equal(normalizeLabel("crime_type", "Murder for hire"), "murder_for_hire");
    assert.equal(normalizeLabel("crime_type", "murder-for-hire"), "murder_for_hire");
    assert.equal(normalizeLabel("status", "acquitted"), "acquitted_or_dismissed");
    assert.equal(normalizeLabel("invoked_counsel", " N "), "no");
    assert.equal(normalizeLabel("status", "pending"), null);
    assert.equal(normalizeLabel("status", ""), null);
  });
});
