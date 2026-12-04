// Checklist section 3: the hand-labelling sheet (AI value vs. a person's value) and its scoring.
import { csvCell, parseCsv } from "./csv";
import type { CaseFacts } from "./types";

export const LABEL_FIELDS = ["crime_type", "status", "suspect_interviewed", "invoked_counsel", "charged_as_adult"] as const;
export type LabelField = (typeof LABEL_FIELDS)[number];

const TRI = ["yes", "no", "unknown"];
export const ALLOWED: Record<LabelField, string[]> = {
  crime_type: ["homicide", "attempted_murder", "murder_for_hire", "other", "unknown"],
  status: ["charged", "trial", "convicted", "sentenced", "appeal_pending", "acquitted_or_dismissed", "unknown"],
  suspect_interviewed: TRI,
  invoked_counsel: TRI,
  charged_as_adult: TRI,
};

/** Accepts the spellings a person is likely to type ("Attempted murder", "appeal pending", "acquitted"). */
export function normalizeLabel(field: LabelField, raw: string): string | null {
  const v = raw.trim().toLowerCase().replace(/[\s/-]+/g, "_");
  if (!v) return null;
  const alias: Record<string, string> = {
    murder: "homicide",
    attempted: "attempted_murder",
    attempt: "attempted_murder",
    hitman: "murder_for_hire",
    hire: "murder_for_hire",
    acquitted: "acquitted_or_dismissed",
    dismissed: "acquitted_or_dismissed",
    acquitted_dismissed: "acquitted_or_dismissed",
    appeal: "appeal_pending",
    y: "yes",
    n: "no",
    u: "unknown",
    not_stated: "unknown",
    "?": "unknown",
  };
  const out = alias[v] ?? v;
  return ALLOWED[field].includes(out) ? out : null;
}

export interface LabelRow {
  item_id: string;
  state: string;
  source: string;
  url: string;
  title: string;
  suspect: string;
  suspect_age: string;
  ai: Record<LabelField, string>;
}

export const LABEL_HEADER = [
  "item_id", "state", "source", "url", "title", "suspect", "suspect_age",
  ...LABEL_FIELDS.flatMap((f) => [`ai_${f}`, `correct_${f}`]),
  "notes",
];

export function aiValues(facts: Partial<CaseFacts>): Record<LabelField, string> {
  return Object.fromEntries(LABEL_FIELDS.map((f) => [f, String(facts[f] ?? "unknown")])) as Record<LabelField, string>;
}

export function labelSheetCsv(rows: LabelRow[]): string {
  const lines = rows.map((r) =>
    [
      r.item_id, r.state, r.source, r.url, r.title, r.suspect, r.suspect_age,
      ...LABEL_FIELDS.flatMap((f) => [r.ai[f], ""]),
      "",
    ].map(csvCell).join(","),
  );
  return [LABEL_HEADER.join(","), ...lines].join("\n") + "\n";
}

export interface LabelScore {
  rows: number;
  /** Non-empty correct_ cells (the person wrote something). */
  answered: number;
  /** Rows the person marked as done ("checked" in notes). */
  checkedRows: number;
  perField: Record<LabelField, { agree: number; total: number }>;
  overall: { agree: number; total: number };
  disagreements: { item_id: string; url: string; field: LabelField; ai: string; person: string; notes: string }[];
  invalid: { item_id: string; field: LabelField; value: string }[];
}

/** Empty `correct_` cell = the person agrees with the AI. Unreadable values are listed and not counted. */
export function scoreLabelSheet(csvText: string): LabelScore {
  const [header, ...body] = parseCsv(csvText.replace(/^﻿/, ""));
  if (!header) throw new Error("The label sheet is empty");
  return scoreLabelRows(header, body);
}

/** Same as scoreLabelSheet, for rows already read (e.g. from the .xlsx version). */
export function scoreLabelRows(header: string[], body: string[][]): LabelScore {
  const col = (name: string) => {
    const i = header.indexOf(name);
    if (i < 0) throw new Error(`The label sheet has no "${name}" column`);
    return i;
  };
  const idCol = col("item_id");
  const urlCol = col("url");
  const notesCol = header.indexOf("notes");
  const perField = Object.fromEntries(LABEL_FIELDS.map((f) => [f, { agree: 0, total: 0 }])) as LabelScore["perField"];
  const out: LabelScore = { rows: body.length, answered: 0, checkedRows: 0, perField, overall: { agree: 0, total: 0 }, disagreements: [], invalid: [] };

  for (const row of body) {
    if (notesCol >= 0 && /\bchecked\b/i.test(row[notesCol] ?? "")) out.checkedRows++;
    for (const f of LABEL_FIELDS) {
      const ai = (row[col(`ai_${f}`)] ?? "").trim();
      const raw = row[col(`correct_${f}`)] ?? "";
      let person = ai;
      if (raw.trim()) {
        out.answered++;
        const n = normalizeLabel(f, raw);
        if (!n) {
          out.invalid.push({ item_id: row[idCol], field: f, value: raw.trim() });
          continue;
        }
        person = n;
      }
      perField[f].total++;
      out.overall.total++;
      if (person === ai) {
        perField[f].agree++;
        out.overall.agree++;
      } else {
        out.disagreements.push({ item_id: row[idCol], url: row[urlCol], field: f, ai, person, notes: notesCol >= 0 ? (row[notesCol] ?? "") : "" });
      }
    }
  }
  return out;
}
