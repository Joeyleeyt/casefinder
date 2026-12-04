// CSV helpers shared by the export route and the pipeline script.
import { STATUS_LABEL, isAccused } from "./labels";
import type { EvaluatedCase } from "./types";

export function csvCell(v: unknown): string {
  const s = v == null ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const CASE_CSV_HEADER = [
  "score", "bucket", "list", "signals_known", "hook", "suspect", "label", "status", "state", "county",
  "investigating_agency", "agency_case_number", "court_case_number", "prosecuting_office",
  "sentence", "to_verify", "flags", "archived_why", "decision", "case_url", "source_urls",
];

/** One CSV row per case. `caseUrl` turns a case id into a link. */
export function casesToCsv(rows: EvaluatedCase[], caseUrl: (id: string) => string, sourceUrls: (c: EvaluatedCase) => string[] = () => []): string {
  const lines = rows.map((c) =>
    [
      c.score, c.bucket, c.list, `${c.signals_known}/${c.signals_total}`, c.hook, c.primary_suspect?.name,
      isAccused(c.facts.status) ? "Accused" : "Convicted",
      STATUS_LABEL[c.facts.status], c.facts.state, c.facts.county, c.facts.investigating_agency,
      c.facts.agency_case_number, c.facts.court_case_number, c.facts.prosecuting_office,
      c.facts.sentence_text, c.to_verify.join("; "), [...c.badges, ...c.date_flags].join("; "),
      c.archived_why, c.record.decision, caseUrl(c.record.id), sourceUrls(c).join(" "),
    ].map(csvCell).join(","),
  );
  return [CASE_CSV_HEADER.join(","), ...lines].join("\n");
}

/** Parses CSV text (quoted fields, doubled quotes, CRLF). Returns rows of cells. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      if (row.some((c) => c !== "")) rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c !== "")) rows.push(row);
  return rows;
}
