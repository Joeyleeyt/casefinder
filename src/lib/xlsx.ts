// Minimal .xlsx writer and reader on Node's built-in zlib (no extra dependency).
// Writes: text and number cells, a few fixed styles, column widths, frozen panes, link cells,
// dropdown lists and hidden columns. Reads: the cell text of one named sheet, which is enough
// to load a sheet back after someone filled it in with Excel or Google Sheets.
import { crc32, deflateRawSync, inflateRawSync } from "node:zlib";

// ---------------------------------------------------------------------------
// Styles (index into cellXfs in styles.xml)
// ---------------------------------------------------------------------------
export const STYLE = {
  normal: 0,
  header: 1, // bold white on dark blue, wrapped, bordered
  cell: 2, // bordered, wrapped
  link: 3, // blue underlined, bordered, wrapped
  ai: 4, // grey fill: a value to check, not to edit
  input: 5, // light yellow fill: the person writes here
  title: 6, // large bold
  text: 7, // wrapped, no border (instruction text)
  bold: 8, // bold, wrapped, no border
} as const;
export type Style = (typeof STYLE)[keyof typeof STYLE];

export type CellValue = string | number | null | undefined;
export interface Cell {
  v: CellValue;
  s?: Style;
  /** External link for this cell. */
  href?: string;
}
export interface Column {
  width: number;
  hidden?: boolean;
}
export interface SheetSpec {
  name: string;
  columns?: Column[];
  rows: (Cell | CellValue)[][];
  /** Freeze the first `rows` rows and the first `cols` columns. */
  freeze?: { rows: number; cols: number };
  /** Height (points) of the first row, e.g. for a wrapped header. */
  headerHeight?: number;
  /** Dropdown lists: 0-based column, first and last 0-based row, allowed values. */
  lists?: { col: number; fromRow: number; toRow: number; values: string[] }[];
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
    // XML 1.0 forbids most control characters
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");

export function colName(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

function colIndex(letters: string): number {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="5">
<font><sz val="11"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
<font><u/><sz val="11"/><color rgb="FF0563C1"/><name val="Calibri"/></font>
<font><b/><sz val="16"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><name val="Calibri"/></font>
</fonts>
<fills count="5">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF1F3864"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFE7E6E6"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFFFF2CC"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="2">
<border><left/><right/><top/><bottom/><diagonal/></border>
<border><left style="thin"><color rgb="FFBFBFBF"/></left><right style="thin"><color rgb="FFBFBFBF"/></right><top style="thin"><color rgb="FFBFBFBF"/></top><bottom style="thin"><color rgb="FFBFBFBF"/></bottom><diagonal/></border>
</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="9">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="2" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="0" fillId="4" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

function sheetXml(sheet: SheetSpec): { xml: string; links: string[] } {
  const links: string[] = [];
  const linkRefs: string[] = [];
  const rowsXml = sheet.rows.map((row, r) => {
    const cells = row.map((raw, c) => {
      const cell: Cell = raw !== null && typeof raw === "object" ? raw : { v: raw };
      const ref = `${colName(c)}${r + 1}`;
      const s = cell.s ? ` s="${cell.s}"` : "";
      if (cell.href) {
        links.push(cell.href);
        linkRefs.push(`<hyperlink ref="${ref}" r:id="rId${links.length}"/>`);
      }
      if (cell.v === null || cell.v === undefined || cell.v === "") return s ? `<c r="${ref}"${s}/>` : "";
      if (typeof cell.v === "number") return `<c r="${ref}"${s}><v>${cell.v}</v></c>`;
      return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${esc(cell.v)}</t></is></c>`;
    });
    const ht = r === 0 && sheet.headerHeight ? ` ht="${sheet.headerHeight}" customHeight="1"` : "";
    return `<row r="${r + 1}"${ht}>${cells.join("")}</row>`;
  });

  let views = `<sheetViews><sheetView workbookViewId="0"/></sheetViews>`;
  if (sheet.freeze && (sheet.freeze.rows || sheet.freeze.cols)) {
    const { rows: fr, cols: fc } = sheet.freeze;
    const pane = fr && fc ? "bottomRight" : fr ? "bottomLeft" : "topRight";
    const split = `${fc ? ` xSplit="${fc}"` : ""}${fr ? ` ySplit="${fr}"` : ""}`;
    views = `<sheetViews><sheetView workbookViewId="0"><pane${split} topLeftCell="${colName(fc)}${fr + 1}" activePane="${pane}" state="frozen"/><selection pane="${pane}"/></sheetView></sheetViews>`;
  }
  const cols = sheet.columns?.length
    ? `<cols>${sheet.columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width}" customWidth="1"${c.hidden ? ` hidden="1"` : ""}/>`).join("")}</cols>`
    : "";
  const lists = sheet.lists?.length
    ? `<dataValidations count="${sheet.lists.length}">${sheet.lists
        .map((l) => {
          const formula = `"${l.values.join(",")}"`;
          if (formula.length > 257) throw new Error("Dropdown list is longer than Excel allows (255 characters)");
          const range = `${colName(l.col)}${l.fromRow + 1}:${colName(l.col)}${l.toRow + 1}`;
          return `<dataValidation type="list" allowBlank="1" showErrorMessage="1" errorTitle="Not in the list" error="Pick a value from the list, or leave the cell empty." sqref="${range}"><formula1>${esc(formula)}</formula1></dataValidation>`;
        })
        .join("")}</dataValidations>`
    : "";
  const hyperlinks = linkRefs.length ? `<hyperlinks>${linkRefs.join("")}</hyperlinks>` : "";
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${views}<sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${rowsXml.join("")}</sheetData>${lists}${hyperlinks}<pageMargins left="0.5" right="0.5" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>`;
  return { xml, links };
}

export function writeXlsx(sheets: SheetSpec[]): Buffer {
  const files: { name: string; data: string }[] = [];
  const wbSheets: string[] = [];
  const wbRels: string[] = [];
  const overrides: string[] = [];
  sheets.forEach((sheet, i) => {
    if (sheet.name.length > 31 || /[\\/?*[\]:]/.test(sheet.name)) throw new Error(`Bad sheet name: ${sheet.name}`);
    const n = i + 1;
    const { xml, links } = sheetXml(sheet);
    files.push({ name: `xl/worksheets/sheet${n}.xml`, data: xml });
    if (links.length) {
      files.push({
        name: `xl/worksheets/_rels/sheet${n}.xml.rels`,
        data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${links
          .map((href, j) => `<Relationship Id="rId${j + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${esc(href)}" TargetMode="External"/>`)
          .join("")}</Relationships>`,
      });
    }
    wbSheets.push(`<sheet name="${esc(sheet.name)}" sheetId="${n}" r:id="rId${n}"/>`);
    wbRels.push(`<Relationship Id="rId${n}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${n}.xml"/>`);
    overrides.push(`<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`);
  });
  const stylesId = sheets.length + 1;
  wbRels.push(`<Relationship Id="rId${stylesId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`);

  files.unshift(
    {
      name: "[Content_Types].xml",
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${overrides.join("")}</Types>`,
    },
    {
      name: "_rels/.rels",
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    {
      name: "xl/workbook.xml",
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView activeTab="0"/></bookViews><sheets>${wbSheets.join("")}</sheets></workbook>`,
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${wbRels.join("")}</Relationships>`,
    },
    { name: "xl/styles.xml", data: STYLES_XML },
  );
  return zip(files.map((f) => ({ name: f.name, data: Buffer.from(f.data, "utf8") })));
}

// ---------------------------------------------------------------------------
// Zip (deflate, no zip64: fine for small workbooks)
// ---------------------------------------------------------------------------
function zip(files: { name: string; data: Buffer }[]): Buffer {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  const DOS_TIME = 0;
  const DOS_DATE = (2026 - 1980) << 9 | 1 << 5 | 1; // 2026-01-01: fixed, so the output is reproducible
  for (const f of files) {
    const name = Buffer.from(f.name, "utf8");
    const data = deflateRawSync(f.data);
    const crc = crc32(f.data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6); // UTF-8 names
    lh.writeUInt16LE(8, 8); // deflate
    lh.writeUInt16LE(DOS_TIME, 10);
    lh.writeUInt16LE(DOS_DATE, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(data.length, 18);
    lh.writeUInt32LE(f.data.length, 22);
    lh.writeUInt16LE(name.length, 26);
    lh.writeUInt16LE(0, 28);
    local.push(lh, name, data);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt16LE(DOS_TIME, 12);
    ch.writeUInt16LE(DOS_DATE, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(data.length, 20);
    ch.writeUInt32LE(f.data.length, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(offset, 42);
    central.push(ch, name);
    offset += lh.length + name.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, cd, end]);
}

function unzip(buf: Buffer): Map<string, Buffer> {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("Not an .xlsx file (no zip directory found)");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = new Map<string, Buffer>();
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("Damaged .xlsx file (bad zip entry)");
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    const dataStart = localOffset + 30 + buf.readUInt16LE(localOffset + 26) + buf.readUInt16LE(localOffset + 28);
    const raw = buf.subarray(dataStart, dataStart + size);
    if (method === 0) out.set(name, Buffer.from(raw));
    else if (method === 8) out.set(name, inflateRawSync(raw));
    else throw new Error(`Unsupported zip compression (${method}) in ${name}`);
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Reader
// ---------------------------------------------------------------------------
function unescapeXml(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([\w:]+)="([^"]*)"/g)) out[m[1]] = unescapeXml(m[2]);
  return out;
}

/** All text in the <t> elements of a fragment (skips phonetic hints). */
function textOf(fragment: string): string {
  return [...fragment.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "").matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)]
    .map((m) => unescapeXml(m[1]))
    .join("");
}

/** The cell text of one sheet as rows of strings (empty cells are ""). */
export function readXlsxSheet(buf: Buffer, sheetName: string): string[][] {
  const files = unzip(buf);
  const get = (name: string) => files.get(name)?.toString("utf8");
  const workbook = get("xl/workbook.xml");
  if (!workbook) throw new Error("Not an .xlsx file (no workbook)");
  const sheetTag = [...workbook.matchAll(/<sheet\b[^>]*>/g)].map((m) => attrs(m[0])).find((a) => a.name === sheetName);
  if (!sheetTag) throw new Error(`The file has no sheet called "${sheetName}"`);
  const relId = sheetTag["r:id"] ?? Object.entries(sheetTag).find(([k]) => k.endsWith(":id"))?.[1];
  const rels = get("xl/_rels/workbook.xml.rels") ?? "";
  const rel = [...rels.matchAll(/<Relationship\b[^>]*>/g)].map((m) => attrs(m[0])).find((a) => a.Id === relId);
  if (!rel) throw new Error(`Sheet "${sheetName}" has no file in the workbook`);
  const target = rel.Target.startsWith("/") ? rel.Target.slice(1) : `xl/${rel.Target}`;
  const xml = get(target);
  if (!xml) throw new Error(`Missing ${target} in the workbook`);

  const shared = [...(get("xl/sharedStrings.xml") ?? "").matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>|<si\s*\/>/g)].map((m) => textOf(m[1] ?? ""));
  const rows: string[][] = [];
  for (const m of xml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const a = attrs(m[1]);
    const ref = /^([A-Z]+)(\d+)$/.exec(a.r ?? "");
    if (!ref) continue;
    const inner = m[2] ?? "";
    const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
    let text = "";
    if (a.t === "s") text = v != null ? (shared[Number(v)] ?? "") : "";
    else if (a.t === "inlineStr") text = textOf(inner);
    else if (a.t === "b") text = v === "1" ? "TRUE" : "FALSE";
    else text = v != null ? unescapeXml(v) : "";
    const r = Number(ref[2]) - 1;
    const c = colIndex(ref[1]);
    while (rows.length <= r) rows.push([]);
    const row = rows[r];
    while (row.length < c) row.push("");
    row[c] = text;
  }
  return rows;
}
