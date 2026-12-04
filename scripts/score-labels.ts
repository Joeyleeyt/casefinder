// Checklist 3.2: agreement between the AI and a person on the filled label sheet.
//
// Usage:  npm run score-labels -- [--file out/labeling/label-sheet.xlsx|.csv]
//   Default: label-sheet.xlsx if it exists (the version sent to the checker), else label-sheet.csv.
//   An empty correct_<field> cell counts as agreement. Exit code 1 when any field is under 90%.
import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { LABEL_FIELDS, scoreLabelRows, scoreLabelSheet } from "../src/lib/labeling";
import { labelRowsFromXlsx } from "../src/lib/labeling-xlsx";

const TARGET = 0.9;
const { values } = parseArgs({ options: { file: { type: "string" } } });
const xlsxDefault = path.join("out", "labeling", "label-sheet.xlsx");
const file = values.file ?? (existsSync(xlsxDefault) ? xlsxDefault : path.join("out", "labeling", "label-sheet.csv"));

async function main() {
  let s;
  if (file.toLowerCase().endsWith(".xlsx")) {
    const { header, body } = labelRowsFromXlsx(await fs.readFile(file));
    s = scoreLabelRows(header, body);
  } else {
    s = scoreLabelSheet(await fs.readFile(file, "utf8"));
  }
  const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(1)}%` : "n/a");
  console.log(`Label sheet ${file}: ${s.rows} rows, ${s.checkedRows} marked done, ${s.answered} correction(s) written\n`);
  if (s.checkedRows < s.rows) {
    console.log(`NOTE: ${s.rows - s.checkedRows} row(s) are not marked done; an unchecked row counts as agreeing with the AI.\n`);
  }
  if (s.answered === 0) {
    console.log("WARNING: no correct_ cell is filled in. If the sheet has not been labelled yet, the 100% below means nothing");
    console.log("(an empty cell counts as agreeing with the AI). If a person did check every row and agreed with all of it,");
    console.log("write \"checked\" in the notes column of each row so the result can be trusted.\n");
  }
  console.log("Field                  Agreement");
  for (const f of LABEL_FIELDS) {
    const r = s.perField[f];
    console.log(`  ${f.padEnd(21)}${pct(r.agree, r.total).padStart(7)}  (${r.agree}/${r.total})${r.total && r.agree / r.total < TARGET ? "  < 90%" : ""}`);
  }
  console.log(`  ${"overall".padEnd(21)}${pct(s.overall.agree, s.overall.total).padStart(7)}  (${s.overall.agree}/${s.overall.total})`);

  if (s.invalid.length) {
    console.log(`\nUnreadable values (not counted; fix them in the sheet):`);
    for (const x of s.invalid) console.log(`  ${x.item_id} ${x.field}: "${x.value}"`);
  }
  if (s.disagreements.length) {
    console.log(`\nDisagreements (${s.disagreements.length}):`);
    for (const d of s.disagreements) console.log(`  ${d.field.padEnd(20)} AI ${d.ai.padEnd(22)} person ${d.person.padEnd(22)} ${d.url}${d.notes ? `  (${d.notes})` : ""}`);
  }
  const below = LABEL_FIELDS.filter((f) => s.perField[f].total && s.perField[f].agree / s.perField[f].total < TARGET);
  process.exitCode = below.length ? 1 : 0;
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
