// The label sheet as an Excel workbook for a non-technical checker: a "Start here" tab, links,
// grey "AI says" cells, yellow dropdown cells for answers and a "Done?" column. Reading it back
// gives the same columns as label-sheet.csv, so scoring is unchanged.
import { ALLOWED, LABEL_FIELDS, LABEL_HEADER, normalizeLabel, type LabelField } from "./labeling";
import { STYLE, readXlsxSheet, writeXlsx, type Cell, type Column } from "./xlsx";

export const ARTICLES_SHEET = "Articles";

const QUESTION: Record<LabelField, string> = {
  crime_type: "Crime",
  status: "Case status",
  suspect_interviewed: "Talked to police?",
  invoked_counsel: "Asked for a lawyer or refused to talk?",
  charged_as_adult: "Under 18: charged as an adult?",
};

/** How a stored value is shown to the checker: "unknown" reads as "not stated". */
export function showValue(v: string): string {
  return v === "unknown" ? "not stated" : v.replace(/_/g, " ");
}

interface Col {
  key: string;
  header: string;
  width: number;
  hidden?: boolean;
}
const COLS: Col[] = [
  { key: "n", header: "#", width: 5 },
  { key: "title", header: "Article (click to open)", width: 48 },
  { key: "state", header: "State", width: 7 },
  { key: "suspect", header: "Accused (as the AI read it)", width: 18 },
  { key: "suspect_age", header: "Age", width: 6 },
  ...LABEL_FIELDS.flatMap((f) => [
    { key: `ai_${f}`, header: `${QUESTION[f]}\nAI says`, width: 15 },
    { key: `correct_${f}`, header: `${QUESTION[f]}\nYOUR ANSWER\n(only if the AI is wrong)`, width: 17 },
  ]),
  { key: "done", header: "Done?", width: 8 },
  { key: "notes", header: "Notes", width: 30 },
  { key: "item_id", header: "id (do not change)", width: 16, hidden: true },
  { key: "url", header: "url (do not change)", width: 16, hidden: true },
  { key: "source", header: "source (do not change)", width: 12, hidden: true },
];

const START_HERE: (Cell | string)[][] = [
  [{ v: "Checking what the AI read", s: STYLE.title }],
  [],
  [{ v: "What this is", s: STYLE.bold }, { v: "Our tool uses AI to read news articles about US murder cases. For each article it answers 5 questions. Your job is to check those answers against the article. There are 50 articles; it takes about 1 to 2 hours.", s: STYLE.text }],
  [],
  [{ v: "Step 1", s: STYLE.bold }, { v: 'Go to the "Articles" tab (at the bottom of the window).', s: STYLE.text }],
  [{ v: "Step 2", s: STYLE.bold }, { v: "Click the article title. It opens in your browser. Read the article.", s: STYLE.text }],
  [{ v: "Step 3", s: STYLE.bold }, { v: 'For each question, look at the grey "AI says" cell.\n• If the AI is right: leave the yellow cell next to it EMPTY.\n• If the AI is wrong: click the yellow cell and pick the right answer from the list.', s: STYLE.text }],
  [{ v: "Step 4", s: STYLE.bold }, { v: 'When you have finished a row, choose "yes" in the "Done?" column, even if the AI was right about everything.', s: STYLE.text }],
  [{ v: "Step 5", s: STYLE.bold }, { v: "When all 50 rows are done, save the file (keep it as an Excel .xlsx file) and send it back.", s: STYLE.text }],
  [],
  [{ v: "Important", s: STYLE.bold }, { v: "• Answer ONLY from what this one article says. Do not search elsewhere, even if you know more about the case.\n• \"not stated\" means the article does not say. It is NOT the same as \"no\". Example: if the article never mentions a police interview, the answer to \"Talked to police?\" is \"not stated\", not \"no\".\n• If something is wrong with the article (the page won't open, a paywall, it is about a different case, or it covers two cases), write it in \"Notes\" and mark the row Done.\n• Do not change the grey cells, add or delete rows or columns, or rename the tabs.", s: STYLE.text }],
  [],
  [{ v: "Question", s: STYLE.header }, { v: "What it means", s: STYLE.header }, { v: "Answers to pick from", s: STYLE.header }],
  [
    { v: QUESTION.crime_type, s: STYLE.cell },
    { v: 'What crime is the article about? "attempted murder" = someone tried to kill a person who survived. "murder for hire" = someone hired, paid or asked another person to kill someone, and no one was killed. If someone died, it is "homicide". "other" = a different crime.', s: STYLE.cell },
    { v: ALLOWED.crime_type.map(showValue).join(", "), s: STYLE.cell },
  ],
  [
    { v: QUESTION.status, s: STYLE.cell },
    { v: 'The latest stage the article reports.\n• charged = arrested or charged, no trial yet\n• trial = trial scheduled or under way\n• convicted = found guilty or pleaded guilty, not yet sentenced\n• sentenced = the sentence has been given\n• appeal pending = sentenced, and appealing\n• acquitted or dismissed = found not guilty, or charges dropped', s: STYLE.cell },
    { v: ALLOWED.status.map(showValue).join(", "), s: STYLE.cell },
  ],
  [
    { v: QUESTION.suspect_interviewed, s: STYLE.cell },
    { v: "Did the accused speak to police or detectives (an interview, questioning, a statement)?", s: STYLE.cell },
    { v: ALLOWED.suspect_interviewed.map(showValue).join(", "), s: STYLE.cell },
  ],
  [
    { v: QUESTION.invoked_counsel, s: STYLE.cell },
    { v: "Did the accused ask for a lawyer, or refuse to answer police questions?", s: STYLE.cell },
    { v: ALLOWED.invoked_counsel.map(showValue).join(", "), s: STYLE.cell },
  ],
  [
    { v: QUESTION.charged_as_adult, s: STYLE.cell },
    { v: 'Only matters when the accused is under 18. If they are 18 or older and the AI says "not stated", that is correct: leave it empty.', s: STYLE.cell },
    { v: ALLOWED.charged_as_adult.map(showValue).join(", "), s: STYLE.cell },
  ],
  [],
  [{ v: "Note", s: STYLE.bold }, { v: 'The "Accused" and "Age" columns are what the AI found, for reference. You do not need to check them. Everyone named is accused, not necessarily guilty.', s: STYLE.text }],
];

/** Builds the workbook from the label-sheet CSV rows (header = LABEL_HEADER). */
export function labelSheetXlsx(header: string[], body: string[][]): Buffer {
  const idx = (k: string) => {
    const i = header.indexOf(k);
    if (i < 0) throw new Error(`label-sheet.csv has no "${k}" column`);
    return i;
  };
  const rows: (Cell | string | number)[][] = [COLS.map((c) => ({ v: c.header, s: STYLE.header }))];
  body.forEach((r, n) => {
    const val = (k: string) => r[idx(k)] ?? "";
    rows.push(
      COLS.map((c): Cell => {
        if (c.key === "n") return { v: n + 1, s: STYLE.cell };
        if (c.key === "title") return { v: val("title") || val("url"), s: STYLE.link, href: val("url") };
        if (c.key === "done") return { v: "", s: STYLE.input };
        if (c.key === "suspect_age") return { v: val("suspect_age") ? Number(val("suspect_age")) : "", s: STYLE.cell };
        if (c.key.startsWith("ai_")) return { v: showValue(val(c.key)), s: STYLE.ai };
        if (c.key.startsWith("correct_") || c.key === "notes") return { v: val(c.key), s: STYLE.input };
        return { v: val(c.key), s: STYLE.cell };
      }),
    );
  });
  const last = body.length; // 0-based index of the last data row
  const col = (k: string) => COLS.findIndex((c) => c.key === k);
  return writeXlsx([
    {
      name: "Start here",
      columns: [{ width: 22 }, { width: 80 }, { width: 40 }],
      rows: START_HERE,
    },
    {
      name: ARTICLES_SHEET,
      columns: COLS.map((c): Column => ({ width: c.width, hidden: c.hidden })),
      rows,
      freeze: { rows: 1, cols: 2 },
      headerHeight: 62,
      lists: [
        ...LABEL_FIELDS.map((f) => ({ col: col(`correct_${f}`), fromRow: 1, toRow: last, values: ALLOWED[f].map(showValue) })),
        { col: col("done"), fromRow: 1, toRow: last, values: ["yes"] },
      ],
    },
  ]);
}

/** Reads a filled workbook back into label-sheet.csv columns (LABEL_HEADER). */
export function labelRowsFromXlsx(buf: Buffer): { header: string[]; body: string[][] } {
  const [head, ...rest] = readXlsxSheet(buf, ARTICLES_SHEET);
  if (!head) throw new Error(`The "${ARTICLES_SHEET}" tab is empty`);
  const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
  const at = new Map(COLS.map((c) => [c.key, head.findIndex((h) => norm(h) === norm(c.header))]));
  for (const [k, i] of at) if (i < 0 && k !== "n") throw new Error(`The "${ARTICLES_SHEET}" tab has no "${COLS.find((c) => c.key === k)!.header.replace(/\n/g, " ")}" column`);
  const cell = (r: string[], k: string) => (r[at.get(k)!] ?? "").trim();

  const body = rest
    .filter((r) => cell(r, "item_id"))
    .map((r) =>
      LABEL_HEADER.map((k) => {
        if (k === "notes") return [cell(r, "done").toLowerCase() === "yes" ? "checked" : "", cell(r, "notes")].filter(Boolean).join("; ");
        if (k.startsWith("ai_")) {
          const f = k.slice(3) as LabelField;
          return normalizeLabel(f, cell(r, k)) ?? cell(r, k);
        }
        return cell(r, k);
      }),
    );
  return { header: [...LABEL_HEADER], body };
}
