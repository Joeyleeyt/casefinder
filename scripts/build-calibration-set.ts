// Builds calibration_set.csv from the reference channel (config/calibration.json) via NexLev.
//
// Usage:  npm run build-calibration-set -- [--dry-run] [--force]
//   1. Lists the channel's long-form videos (NexLev, ~1 request per 30 videos; cached in out/calibration/).
//   2. Picks the top and bottom `per_group` by relative views (see selectCalibrationSet).
//   3. --dry-run stops here and prints the selection and what the full run would cost.
//   4. Fetches the 2×per_group transcripts (NexLev bulk, 10 per request) and keeps only the first
//      `identify_max_chars` characters, in out/calibration/transcripts/ (re-runs reuse them).
//   5. Asks Haiku which case each video is about (names and places as stated; a minor's name is
//      withheld unless they are stated to be charged as an adult) and writes calibration_set.csv
//      with a case_query column for `npm run calibrate`.
//   Refuses to overwrite an existing calibration_set.csv unless --force.
import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { AiSession, AiUnavailableError } from "../src/lib/ai/client";
import { makeCaseIdentifier, type IdentifiedCase } from "../src/lib/ai/case-identity";
import { selectCalibrationSet } from "../src/lib/calibration";
import { mapLimit } from "../src/lib/collect/http";
import { NexlevClient, type ChannelVideo } from "../src/lib/collect/nexlev";
import { aiConfig, calibrationConfig as cal, priceFor } from "../src/lib/config";
import { csvCell } from "../src/lib/csv";

const { values } = parseArgs({ options: { "dry-run": { type: "boolean", default: false }, force: { type: "boolean", default: false }, refresh: { type: "boolean", default: false } } });
const root = process.cwd();
const outFile = path.join(root, "calibration_set.csv");
const cacheDir = path.join(root, "out", "calibration");
const usd = (n: number) => `$${n.toFixed(n < 0.1 ? 4 : 2)}`;

async function main() {
  const key = process.env.NEXLEV_API_KEY;
  if (!key) throw new Error("NEXLEV_API_KEY is not set in .env");
  if (!values["dry-run"] && existsSync(outFile) && !values.force) throw new Error("calibration_set.csv already exists. Use --force to replace it.");
  const nexlev = new NexlevClient(key);
  await fs.mkdir(path.join(cacheDir, "transcripts"), { recursive: true });

  // ---- 1. Video list (cached for a day) ----
  const listFile = path.join(cacheDir, `videos-${cal.channel_id}.json`);
  let videos: ChannelVideo[];
  const cached = existsSync(listFile) && !values.refresh ? JSON.parse(await fs.readFile(listFile, "utf8")) as { at: string; videos: ChannelVideo[] } : null;
  if (cached && Date.now() - Date.parse(cached.at) < 86_400_000) {
    videos = cached.videos;
    console.log(`${cal.channel_name}: ${videos.length} videos (cached list from ${cached.at.slice(0, 16)})`);
  } else {
    videos = await nexlev.channelVideos(cal.channel_id);
    await fs.writeFile(listFile, JSON.stringify({ at: new Date().toISOString(), videos }, null, 1), "utf8");
    console.log(`${cal.channel_name}: ${videos.length} videos listed (${nexlev.requests} NexLev requests)`);
  }

  // ---- 2. Selection ----
  const sel = selectCalibrationSet(videos, {
    now: new Date(), minAgeDays: cal.min_age_days, minMinutes: cal.min_minutes, perGroup: cal.per_group, window: cal.neighbour_window, rankBy: cal.rank_by,
  });
  console.log(`Eligible: ${sel.eligible} (left out: ${sel.excluded.short} under ${cal.min_minutes} min, ${sel.excluded.recent} newer than ${cal.min_age_days} days)`);
  console.log(`Picked ${sel.top.length} top and ${sel.bottom.length} bottom by ${cal.rank_by === "relative" ? "views relative to neighbouring uploads" : "views"}.`);
  const fmt = (v: (typeof sel.top)[number]) => `${v.relative.toFixed(2).padStart(6)}×  ${String(v.views).padStart(9)}  ${v.upload_date}  ${v.title.slice(0, 70)}`;
  console.log("\nTop 5:");
  sel.top.slice(0, 5).forEach((v) => console.log("  " + fmt(v)));
  console.log("Bottom 5:");
  sel.bottom.slice(0, 5).forEach((v) => console.log("  " + fmt(v)));
  const views = (xs: { views: number }[]) => xs.map((x) => x.views).sort((a, b) => a - b);
  const med = (xs: number[]) => xs[Math.floor(xs.length / 2)] ?? 0;
  console.log(`Median views: top ${med(views(sel.top)).toLocaleString()}, bottom ${med(views(sel.bottom)).toLocaleString()}`);

  const picked = [...sel.top.map((v) => ({ ...v, group: "top" as const })), ...sel.bottom.map((v) => ({ ...v, group: "bottom" as const }))];
  const haveText = new Set<string>();
  for (const v of picked) if (existsSync(path.join(cacheDir, "transcripts", `${v.video_id}.txt`))) haveText.add(v.video_id);
  const toFetch = picked.filter((v) => !haveText.has(v.video_id));
  const price = priceFor(aiConfig.models.identify) ?? { input: 0, output: 0 };
  const estAi = (picked.length * ((aiConfig.identify_max_chars / 4 + 900) * price.input + 250 * price.output)) / 1_000_000;
  console.log(`\nFull run: ${Math.ceil(toFetch.length / 10)} NexLev transcript requests (${haveText.size} transcripts already cached), ${picked.length} AI calls (${aiConfig.models.identify}), est. ≤ ${usd(estAi)}.`);
  if (values["dry-run"]) {
    console.log(`Dry run: nothing written. NexLev requests this run: ${nexlev.requests}.`);
    return;
  }

  // ---- 3. Transcripts (only the start is kept) ----
  const { texts, failed } = await nexlev.transcripts(toFetch.map((v) => v.video_id));
  for (const [id, text] of texts) await fs.writeFile(path.join(cacheDir, "transcripts", `${id}.txt`), text.slice(0, aiConfig.identify_max_chars), "utf8");
  console.log(`Transcripts: ${texts.size + haveText.size} of ${picked.length}${failed.length ? ` (none for: ${failed.join(", ")})` : ""}`);

  // ---- 4. Identify the case (Haiku) ----
  const session = new AiSession();
  const identify = makeCaseIdentifier(session);
  const ids = new Map<string, IdentifiedCase | string>();
  await mapLimit(picked, aiConfig.concurrency, async (v) => {
    const file = path.join(cacheDir, "transcripts", `${v.video_id}.txt`);
    if (!existsSync(file)) return void ids.set(v.video_id, "no transcript");
    if (session.unavailableReason) return void ids.set(v.video_id, "AI unavailable");
    try {
      ids.set(v.video_id, await identify(v, await fs.readFile(file, "utf8")));
    } catch (e) {
      ids.set(v.video_id, e instanceof AiUnavailableError ? "AI unavailable" : e instanceof Error ? e.message.slice(0, 120) : String(e));
    }
  });

  // ---- 5. Write calibration_set.csv ----
  const header = [
    "video_id", "title", "views", "upload_date", "length", "group", "relative_views", "case_query",
    "suspect", "victim", "city", "state", "year", "identity_confidence", "juvenile_name_withheld", "note",
  ];
  const rows = picked.map((v) => {
    const id = ids.get(v.video_id);
    const c = typeof id === "object" ? id : null;
    return [
      v.video_id, v.title, v.views, v.upload_date, v.length, v.group, v.relative.toFixed(3), c?.case_query ?? "",
      c?.suspect_name ?? "", c?.victim_name ?? "", c?.city ?? "", c?.state ?? "", c?.year ?? "", c?.confidence ?? "",
      c?.juvenile_name_withheld ? "yes" : "no", c ? c.note : (id ?? ""),
    ].map(csvCell).join(",");
  });
  await fs.writeFile(outFile, [header.join(","), ...rows].join("\n") + "\n", "utf8");

  const all = [...ids.values()].filter((x): x is IdentifiedCase => typeof x === "object");
  const by = (k: string) => all.filter((x) => x.confidence === k).length;
  const t = session.totals();
  console.log(`\nWrote calibration_set.csv: ${picked.length} videos (${sel.top.length} top, ${sel.bottom.length} bottom).`);
  console.log(`Case identified: ${all.filter((x) => x.case_query).length} have a news query · confidence high ${by("high")}, medium ${by("medium")}, low ${by("low")} · juvenile (name withheld) ${all.filter((x) => x.juvenile_name_withheld).length}`);
  console.log(`NexLev requests: ${nexlev.requests} · AI: ${t.calls} calls, ${t.input_tokens.toLocaleString()} in / ${t.output_tokens.toLocaleString()} out, est. ${usd(t.cost_usd)}`);
  for (const n of session.notes) console.log(`  AI note: ${n}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
