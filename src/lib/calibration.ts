// Statistics and input parsing for scripts/calibrate.ts.
import { parseCsv } from "./csv";

export interface CalibrationVideo {
  video_id: string;
  title: string;
  views: number;
  upload_date: string;
  length: string;
  group: "top" | "bottom";
  /** News search for the case (from build-calibration-set); when empty, the title is used. */
  case_query: string;
  /** The suspect is a minor in juvenile court: the app can never use this case. */
  juvenile: boolean;
  /** Suspect name as heard in the video (auto-captions, may be misspelled); empty when unknown or withheld. */
  suspect: string;
}

function editDistance(a: string, b: string): number {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0];
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return d[b.length];
}

/**
 * Loose name check for calibration: does a name found in the news match the name heard in the video?
 * True when the last names are within 2 edits (auto-captions misspell names), e.g. "Danielczyk" ~ "Danielczak".
 */
export function namesMatch(heard: string, found: string): boolean {
  const last = (s: string) => s.toLowerCase().replace(/\b(jr|sr|ii|iii|iv)\b\.?/g, "").replace(/[^a-z\s-]/g, "").trim().split(/\s+/).pop() ?? "";
  const a = last(heard);
  const b = last(found);
  if (a.length < 3 || b.length < 3) return false;
  return editDistance(a, b) <= (Math.min(a.length, b.length) >= 6 ? 2 : 1);
}

/**
 * Reads calibration_set.csv (header row: video_id, title, views, upload_date, length; optional group).
 * Without a "group" column, the higher-viewed half is "top" and the rest "bottom".
 */
export function parseCalibrationCsv(text: string): CalibrationVideo[] {
  const [header, ...rows] = parseCsv(text);
  if (!header) throw new Error("calibration_set.csv is empty");
  const col = (name: string) => header.findIndex((h) => h.trim().toLowerCase() === name);
  const idx = {
    id: col("video_id"), title: col("title"), views: col("views"), date: col("upload_date"), length: col("length"), group: col("group"),
    query: col("case_query"), juvenile: col("juvenile_name_withheld"), suspect: col("suspect"),
  };
  for (const k of ["id", "title", "views"] as const) {
    if (idx[k] < 0) throw new Error(`calibration_set.csv needs a "${k === "id" ? "video_id" : k}" column`);
  }
  const videos = rows.map((r) => ({
    video_id: r[idx.id]?.trim() ?? "",
    title: r[idx.title]?.trim() ?? "",
    views: Number((r[idx.views] ?? "").replace(/[^\d.]/g, "")) || 0,
    upload_date: idx.date >= 0 ? (r[idx.date] ?? "").trim() : "",
    length: idx.length >= 0 ? (r[idx.length] ?? "").trim() : "",
    group: (idx.group >= 0 ? r[idx.group]?.trim().toLowerCase() : "") as string,
    case_query: idx.query >= 0 ? (r[idx.query] ?? "").trim() : "",
    juvenile: idx.juvenile >= 0 ? (r[idx.juvenile] ?? "").trim().toLowerCase() === "yes" : false,
    suspect: idx.suspect >= 0 ? (r[idx.suspect] ?? "").trim() : "",
  }));
  if (videos.every((v) => v.group === "top" || v.group === "bottom")) return videos as CalibrationVideo[];
  const sorted = [...videos].sort((a, b) => b.views - a.views);
  const half = Math.ceil(sorted.length / 2);
  return sorted.map((v, i) => ({ ...v, group: i < half ? "top" : "bottom" }));
}

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** AUC = chance that a random top video scores higher than a random bottom one (ties count half). */
export function auc(top: number[], bottom: number[]): number | null {
  if (!top.length || !bottom.length) return null;
  let wins = 0;
  for (const t of top) for (const b of bottom) wins += t > b ? 1 : t === b ? 0.5 : 0;
  return wins / (top.length * bottom.length);
}

export interface SelectableVideo {
  video_id: string;
  views: number;
  upload_date: string;
  minutes: number;
}

/**
 * Picks the top and bottom `perGroup` videos for calibration.
 * - Only videos of at least `minMinutes` that are at least `minAgeDays` old (they've had time to collect views).
 * - Ranked by "relative views": views divided by the median views of the `window` videos uploaded
 *   just before and after it. That corrects for the channel growing over time, so old videos are
 *   not "bottom" just because the channel was smaller then. `videos` must be in upload order.
 */
export function selectCalibrationSet<T extends SelectableVideo>(
  videos: T[],
  opts: { now: Date; minAgeDays: number; minMinutes: number; perGroup: number; window: number; rankBy: "relative" | "views" },
): { top: (T & { relative: number })[]; bottom: (T & { relative: number })[]; eligible: number; excluded: { short: number; recent: number } } {
  const cutoff = opts.now.getTime() - opts.minAgeDays * 86_400_000;
  const short = videos.filter((v) => v.minutes < opts.minMinutes).length;
  const long = videos.filter((v) => v.minutes >= opts.minMinutes);
  const recent = long.filter((v) => !(Date.parse(v.upload_date) <= cutoff)).length;
  const eligible = long.filter((v) => Date.parse(v.upload_date) <= cutoff);
  const scored = eligible.map((v, i) => {
    const near = [...eligible.slice(Math.max(0, i - opts.window), i), ...eligible.slice(i + 1, i + 1 + opts.window)].map((x) => x.views);
    const m = median(near) ?? v.views;
    return { ...v, relative: opts.rankBy === "views" ? v.views : m > 0 ? v.views / m : 0 };
  });
  const ranked = [...scored].sort((a, b) => b.relative - a.relative);
  const n = Math.min(opts.perGroup, Math.floor(ranked.length / 2));
  return { top: ranked.slice(0, n), bottom: ranked.slice(-n).reverse(), eligible: eligible.length, excluded: { short, recent } };
}

/** Turns a video title into a news search: drops channel boilerplate words and bracketed text. */
export function queryFromTitle(title: string): string {
  const cleaned = title
    .replace(/[([{][^)\]}]*[)\]}]/g, " ")
    .replace(/\b(full|police|interrogation|interview|bodycam|body cam|footage|video|documentary|true crime|case|ep(isode)?\s*\d+)\b/gi, " ")
    .replace(/[|:–—#"“”!?]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return `${cleaned} murder`;
}
