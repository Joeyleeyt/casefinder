// Signal report (checklist 4.5): which scoring signals show up in the channel's top videos vs. its
// bottom ones, from the per-video file `npm run calibrate` writes. Reads only; never changes config.
//
// Usage: npm run signal-report -- [--file out/calibration-DATE.csv] [--subset found|matched|all] [--try key=points,...]
//   --subset  which videos count (default "found": a case was extracted)
//   --try     re-score in memory with other weights, e.g. --try cover_story=10,child_victim=0
//             Shows the AUC those weights would give. Nothing is written: edit config/scoring.json by hand.
import { promises as fs } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { auc, median } from "../src/lib/calibration";
import { parseCsv } from "../src/lib/csv";

interface Row {
  group: "top" | "bottom";
  juvenile: boolean;
  found: boolean;
  matched: boolean;
  /** Applied signals with the points they had in the run. */
  signals: Map<string, number>;
}

function rescore(r: Row, weights: Map<string, number>): number {
  let raw = 0;
  for (const [k, p] of r.signals) raw += weights.has(k) ? weights.get(k)! : p;
  return Math.max(0, Math.min(100, raw));
}

function aucOf(rows: Row[], weights = new Map<string, number>()): number | null {
  return auc(
    rows.filter((r) => r.group === "top").map((r) => rescore(r, weights)),
    rows.filter((r) => r.group === "bottom").map((r) => rescore(r, weights)),
  );
}

const fmt = (a: number | null) => (a === null ? "n/a" : a.toFixed(3));
const pct = (n: number, d: number) => (d ? `${Math.round((100 * n) / d)}%` : "-");

async function latestFile(): Promise<string> {
  const dir = path.join(process.cwd(), "out");
  const files = (await fs.readdir(dir)).filter((f) => /^calibration-\d{4}-\d{2}-\d{2}\.csv$/.test(f)).sort();
  if (!files.length) throw new Error("No out/calibration-*.csv yet. Run `npm run calibrate` first.");
  return path.join(dir, files[files.length - 1]);
}

async function main() {
  const { values } = parseArgs({
    options: { file: { type: "string" }, subset: { type: "string", default: "found" }, try: { type: "string" } },
  });
  const file = values.file ? path.resolve(values.file) : await latestFile();
  const [header, ...lines] = parseCsv(await fs.readFile(file, "utf8"));
  const col = (n: string) => header.indexOf(n);
  for (const n of ["group", "signals", "list"]) if (col(n) < 0) throw new Error(`${path.basename(file)} has no "${n}" column (re-run calibrate)`);
  const all: Row[] = lines.filter((l) => l.length > 1).map((l) => ({
    group: l[col("group")] as "top" | "bottom",
    juvenile: l[col("juvenile")] === "yes",
    found: !!l[col("list")],
    matched: l[col("name_match")] === "yes",
    signals: new Map(
      (l[col("signals")] || "").split(";").filter(Boolean).map((s) => {
        const i = s.lastIndexOf(":");
        return [s.slice(0, i), Number(s.slice(i + 1))] as [string, number];
      }),
    ),
  }));
  const rows = values.subset === "all" ? all : values.subset === "matched" ? all.filter((r) => r.matched) : all.filter((r) => r.found);
  const top = rows.filter((r) => r.group === "top");
  const bottom = rows.filter((r) => r.group === "bottom");
  console.log(`${path.relative(process.cwd(), file)} · subset "${values.subset}": ${top.length} top, ${bottom.length} bottom`);
  console.log(`Median score: top ${median(top.map((r) => rescore(r, new Map()))) ?? "-"}, bottom ${median(bottom.map((r) => rescore(r, new Map()))) ?? "-"} · AUC ${fmt(aucOf(rows))}\n`);

  const keys = [...new Set(rows.flatMap((r) => [...r.signals.keys()]))].sort();
  console.log("Signal                      points   in top   in bottom   AUC if 0");
  for (const k of keys) {
    const pts = rows.find((r) => r.signals.has(k))!.signals.get(k)!;
    const t = top.filter((r) => r.signals.has(k)).length;
    const b = bottom.filter((r) => r.signals.has(k)).length;
    console.log(`${k.padEnd(26)} ${String(k === "state" ? "var" : pts).padStart(7)}   ${pct(t, top.length).padStart(6)}   ${pct(b, bottom.length).padStart(9)}   ${fmt(aucOf(rows, new Map([[k, 0]]))).padStart(8)}`);
  }
  console.log(`\nA signal helps when it is more common in top than bottom. "AUC if 0" above the current AUC means that weight is hurting on this set.`);

  if (values.try) {
    const w = new Map<string, number>();
    for (const part of values.try.split(",")) {
      const [k, v] = part.split("=");
      if (!k || v === undefined || Number.isNaN(Number(v))) throw new Error(`Bad --try entry "${part}" (use key=points)`);
      w.set(k.trim(), Number(v));
    }
    console.log(`\nWith ${values.try}: AUC ${fmt(aucOf(rows, w))} (was ${fmt(aucOf(rows))}); on all videos ${fmt(aucOf(all, w))} (was ${fmt(aucOf(all))}).`);
    console.log("Not applied. Weights stay in config/scoring.json until someone edits it.");
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
