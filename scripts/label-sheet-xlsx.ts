// Checklist 3.1: the label sheet as an Excel file to send to the person who checks it.
//
// Usage:  npm run label-sheet:xlsx -- [--force]
//   Reads out/labeling/label-sheet.csv (same 50 rows, made by make-label-sheet) and writes
//   out/labeling/label-sheet.xlsx: a "Start here" tab, links, dropdown answers and a Done column.
//   When it comes back filled in, `npm run score-labels` reads the .xlsx directly.
//   Refuses to overwrite an .xlsx that already has answers in it, unless --force.
import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { parseCsv } from "../src/lib/csv";
import { scoreLabelRows } from "../src/lib/labeling";
import { labelRowsFromXlsx, labelSheetXlsx } from "../src/lib/labeling-xlsx";

const { values } = parseArgs({ options: { force: { type: "boolean", default: false } } });
const dir = path.join(process.cwd(), "out", "labeling");
const csvPath = path.join(dir, "label-sheet.csv");
const xlsxPath = path.join(dir, "label-sheet.xlsx");

async function main() {
  if (!existsSync(csvPath)) throw new Error(`${csvPath} not found. Run \`npm run make-label-sheet\` first.`);
  if (existsSync(xlsxPath) && !values.force) {
    const { header, body } = labelRowsFromXlsx(await fs.readFile(xlsxPath));
    const s = scoreLabelRows(header, body);
    if (s.answered > 0 || s.checkedRows > 0)
      throw new Error(`${xlsxPath} already has answers (${s.answered} corrections, ${s.checkedRows} rows done). Use --force to overwrite it.`);
  }
  const [header, ...body] = parseCsv((await fs.readFile(csvPath, "utf8")).replace(/^﻿/, ""));
  const rows = body.filter((r) => r.some((c) => c.trim()));
  const buf = labelSheetXlsx(header, rows);

  // Check the file reads back to the same AI values before handing it over.
  const back = labelRowsFromXlsx(buf);
  const ai = (h: string[], r: string[]) => h.map((k, i) => (k.startsWith("ai_") || k === "item_id" ? r[i] : null)).filter((v) => v !== null).join("|");
  const same = back.body.length === rows.length && rows.every((r, i) => ai(header, r) === ai(back.header, back.body[i]));
  if (!same) throw new Error("The workbook did not read back to the same rows; not written");

  await fs.writeFile(xlsxPath, buf);
  console.log(`Wrote ${path.relative(process.cwd(), xlsxPath)} (${rows.length} articles, ${(buf.length / 1024).toFixed(0)} KB). Send it as is; it has its own instructions.`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
