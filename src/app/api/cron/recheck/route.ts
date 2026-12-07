// Watchlist re-check, every other Monday (vercel.json + cron_min_gap_hours): one search per Watchlist case for sentencing or verdict news; new
// items merge into their case, so a sentenced case moves to Ready. Capped by config/ai.json:
// recheck_max_serper_calls searches, default_limit items to AI, cron_time_budget_seconds.
import { aiConfig, statesConfig } from "@/lib/config";
import { cronRequest, cronResponse, runJob } from "@/lib/jobs/cron";
import { runLivePipeline } from "@/lib/jobs/pipeline";

export const maxDuration = 800;

export async function GET(request: Request) {
  const req = cronRequest(request);
  if (!req.ok) return req.response;
  const start = Date.now();
  const reply = await runJob("recheck", { dry: req.dry }, async (log) => {
    const r = await runLivePipeline(
      {
        limit: Math.min(req.limit ?? aiConfig.default_limit, aiConfig.default_limit),
        since: aiConfig.recheck_since_days,
        recheck: true,
        states: statesConfig.active,
        onlyState: null,
        dryRun: req.dry,
        deadline: start + aiConfig.cron_time_budget_seconds * 1000,
        hardDeadline: start + (maxDuration - 60) * 1000,
      },
      log,
    );
    return r.aiUnavailable ? { ok: false, summary: `AI unavailable: ${r.aiUnavailable}. ${r.summary}` } : { ok: true, summary: r.summary };
  });
  return cronResponse(reply);
}
