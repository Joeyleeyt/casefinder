// Calibration (spec, phase 1): do our scores separate the reference channel's top videos from its
// bottom ones? For each video in calibration_set.csv, find its case in the news, run the pipeline
// in memory (nothing is saved to the live store), and take the best case score.
// Reports the top-group and bottom-group medians and the AUC (target ≥ 0.70).
//
// Usage: npm run calibrate -- [--file calibration_set.csv] [--articles 3] [--videos 10] [--dry-run] [--yes]
//   --articles n  news articles per video sent through the pipeline (default 3)
//   --videos n    only the first n videos of each group (for a cheap trial)
//   --dry-run     check the file and print the Serper searches and AI cost; no calls
//   --yes         needed when the run would send more than "confirm_above_items" items to AI
// Uses the case_query column (from `npm run build-calibration-set`) when present, else the title,
// as a Serper web search (older cases are missing from the news index).
import { promises as fs } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { AiSession, AiUnavailableError, NeedsReviewError } from "../src/lib/ai/client";
import { makeExtractor } from "../src/lib/ai/extract";
import { makeRelevanceFilter } from "../src/lib/ai/relevance";
import { auc, median, namesMatch, parseCalibrationCsv, queryFromTitle, type CalibrationVideo } from "../src/lib/calibration";
import type { EvaluatedCase } from "../src/lib/types";
import { ArticleFetcher } from "../src/lib/collect/fetch-article";
import { DomainLimiter } from "../src/lib/collect/http";
import { serperNews } from "../src/lib/collect/serper";
import { urlHash } from "../src/lib/collect/url";
import { aiConfig, priceFor } from "../src/lib/config";
import { csvCell } from "../src/lib/csv";
import { evaluateCase } from "../src/lib/pipeline/evaluate";
import { analyzeItems, applyAnalyses, type PipelineInput } from "../src/lib/pipeline/run";
import { emptyStore } from "../src/lib/store";

/** Search results tried per video to get `--articles` readable pages (many sites block or paywall). */
const MAX_LINKS_TRIED = 8;

/** Upper bound per article: relevance + extraction (no hooks in calibration). */
function estimateCost(items: number): number {
  const p = (m: string) => priceFor(m) ?? { input: 0, output: 0 };
  const chars = aiConfig.estimate_article_chars;
  const rel = ((chars / 4 + 600) * p(aiConfig.models.relevance).input + aiConfig.estimate_output_tokens.relevance * p(aiConfig.models.relevance).output) / 1e6;
  const ext = ((chars / 4 + 3500) * p(aiConfig.models.extract).input + aiConfig.estimate_output_tokens.extract * p(aiConfig.models.extract).output) / 1e6;
  return items * (rel + ext);
}

interface Result {
  video: CalibrationVideo;
  query: string;
  articles: number;
  score: number;
  suspect: string;
  /** Does the extracted suspect match the name heard in the video? yes / no / n/a (no name in the set). */
  name_match: string;
  /** Applied signal keys of the best case, for the signal report (checklist 4.5). */
  signals: string[];
  known: string;
  list: string;
  note: string;
}

async function main() {
  const { values } = parseArgs({
    options: {
      file: { type: "string", default: "calibration_set.csv" },
      articles: { type: "string", default: "3" },
      videos: { type: "string" },
      "dry-run": { type: "boolean", default: false },
      yes: { type: "boolean", default: false },
    },
  });
  const file = path.resolve(values.file!);
  let text: string;
  try {
    text = await fs.readFile(file, "utf8");
  } catch {
    console.log(`${path.relative(process.cwd(), file)} not found. Add the calibration set (video_id, title, views, upload_date, length) and run again.`);
    return;
  }
  const perVideo = Math.max(1, Number(values.articles));
  let videos = parseCalibrationCsv(text);
  if (values.videos) {
    const n = Number(values.videos);
    videos = [...videos.filter((v) => v.group === "top").slice(0, n), ...videos.filter((v) => v.group === "bottom").slice(0, n)];
  }
  const maxAiItems = videos.length * perVideo;
  const count = (g: string) => videos.filter((v) => v.group === g).length;
  const withQuery = videos.filter((v) => v.case_query).length;
  console.log(`${videos.length} videos (${count("top")} top, ${count("bottom")} bottom); ${withQuery} with a case query, ${videos.length - withQuery} will search by title; ${videos.filter((v) => v.juvenile).length} juvenile (name withheld).`);
  const broken = videos.filter((v) => !v.video_id || !v.title || !v.views);
  if (broken.length) console.log(`Rows missing video_id, title or views: ${broken.map((v) => v.video_id || v.title || "?").join(", ")}`);
  const est = estimateCost(maxAiItems);
  console.log(`Up to ${perVideo} articles each: up to ${maxAiItems} items to AI (est. ≤ $${est.toFixed(2)}) and ${videos.length} Serper searches.`);
  if (values["dry-run"]) {
    console.log("Dry run: no calls made.");
    return;
  }
  if (maxAiItems > aiConfig.confirm_above_items && !values.yes) {
    console.log(`That is more than ${aiConfig.confirm_above_items} items. Re-run with --yes to confirm, or use --videos to try fewer.`);
    return;
  }
  const apiKey = process.env.SERPER_API_KEY;
  if (!apiKey) throw new Error("SERPER_API_KEY is not set");

  const session = new AiSession();
  const ai = { relevance: makeRelevanceFilter(session), extract: makeExtractor(session) };
  const errors = { isNeedsReview: (e: unknown) => e instanceof NeedsReviewError, isUnavailable: (e: unknown) => e instanceof AiUnavailableError };
  const fetcher = new ArticleFetcher({ limiter: new DomainLimiter(1000) });
  const results: Result[] = [];

  for (const [i, video] of videos.entries()) {
    // Web search, not the news index: most of these cases are years old. Quotes are dropped because
    // names come from auto-captions and an exact-match quote on a misspelling finds nothing.
    const query = (video.case_query || queryFromTitle(video.title)).replace(/"/g, "");
    const r: Result = { video, query, articles: 0, score: 0, suspect: "", name_match: "", signals: [], known: "", list: "", note: "" };
    try {
      const found = await serperNews(query, { apiKey, tbs: null, endpoint: "search" });
      const inputs: PipelineInput[] = [];
      for (const c of found.slice(0, MAX_LINKS_TRIED)) {
        if (inputs.length >= perVideo) break;
        const page = await fetcher.fetch(c.url);
        if (!page.ok) continue;
        inputs.push({
          item: { id: `itm-${urlHash(c.url).slice(0, 12)}`, url: c.url, title: c.title, publisher: c.publisher, published_at: c.published_at, source_type: c.source_type, state: null, collector: "serper" },
          text: `${c.title}\n\n${page.text}`,
        });
      }
      r.articles = inputs.length;
      const store = emptyStore();
      applyAnalyses(store, await analyzeItems(store, inputs, ai, { concurrency: aiConfig.concurrency, errors }), { items_in: inputs.length, mode: "live" });
      // Prefer the case whose suspect matches the name heard in the video, then the highest score.
      const matches = (e: EvaluatedCase) => !!video.suspect && namesMatch(video.suspect, e.primary_suspect?.name ?? "");
      const best = store.cases.map((c) => evaluateCase(c)).sort((a, b) => Number(matches(b)) - Number(matches(a)) || b.score - a.score)[0];
      if (best) {
        r.score = best.score;
        r.suspect = best.primary_suspect?.name ?? "";
        r.name_match = video.suspect ? (matches(best) ? "yes" : "no") : "n/a";
        r.signals = best.signals.filter((s) => s.applied).map((s) => `${s.key}:${s.points}`);
        r.known = `${best.signals_known}/${best.signals_total}`;
        r.list = best.list;
        if (best.archived_why) r.note = best.archived_why;
      } else r.note = inputs.length ? "no case extracted" : "no article text";
    } catch (e) {
      r.note = e instanceof Error ? e.message : String(e);
    }
    results.push(r);
    console.log(`[${i + 1}/${videos.length}] ${video.group.padEnd(6)} ${String(r.score).padStart(3)}  ${video.title.slice(0, 70)}${r.note ? `  (${r.note})` : ""}`);
    if (session.unavailableReason) {
      console.error(`AI unavailable: ${session.unavailableReason}. Stopping.`);
      break;
    }
  }

  const t = session.totals();
  const line = (label: string, rs: Result[]) => {
    const top = rs.filter((r) => r.video.group === "top").map((r) => r.score);
    const bottom = rs.filter((r) => r.video.group === "bottom").map((r) => r.score);
    const a = auc(top, bottom);
    console.log(`${label.padEnd(44)} ${String(top.length).padStart(3)} top / ${String(bottom.length).padStart(3)} bottom · medians ${median(top) ?? "-"} / ${median(bottom) ?? "-"} · AUC ${a === null ? "n/a" : a.toFixed(3)}`);
  };
  console.log("\nAUC (target ≥ 0.70):");
  line("All videos (no case found = score 0)", results);
  line("Without juvenile-court videos", results.filter((r) => !r.video.juvenile));
  line("Case found", results.filter((r) => r.list));
  line("Case found and suspect name matches", results.filter((r) => r.name_match === "yes"));
  console.log(`Cases found for ${results.filter((r) => r.list).length} of ${results.length} videos; suspect name matches for ${results.filter((r) => r.name_match === "yes").length}.`);
  console.log(`AI: ${t.calls} calls, ${t.input_tokens.toLocaleString()} in / ${t.output_tokens.toLocaleString()} out, est. $${t.cost_usd.toFixed(4)}`);

  const now = new Date();
  const localDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const out = path.join(process.cwd(), "out", `calibration-${localDate}.csv`);
  await fs.mkdir(path.dirname(out), { recursive: true });
  const header = "video_id,group,views,juvenile,title,query,articles,score,list,signals_known,signals,suspect,name_match,note";
  const lines = results.map((r) =>
    [r.video.video_id, r.video.group, r.video.views, r.video.juvenile ? "yes" : "no", r.video.title, r.query, r.articles, r.score, r.list, r.known, r.signals.join(";"), r.suspect, r.name_match, r.note].map(csvCell).join(","),
  );
  await fs.writeFile(out, [header, ...lines].join("\n"), "utf8");
  console.log(`Per-video results: ${path.relative(process.cwd(), out)}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
