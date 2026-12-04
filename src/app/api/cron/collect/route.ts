// Daily collection (vercel.json): search, feeds, AI extraction, merge, hooks, in one run.
// The spec's separate "process" step existed to hand items to the Batches API, which the AI gateway
// does not offer, so this one job does both. Capped by config/ai.json: default_limit items to AI,
// serper_max_calls_per_run searches, and cron_time_budget_seconds.
import { aiConfig, statesConfig } from "@/lib/config";
import { cronRequest, cronResponse, runJob } from "@/lib/jobs/cron";
import { runLivePipeline } from "@/lib/jobs/pipeline";

export const maxDuration = 800;

export async function GET(request: Request) {
  const req = cronRequest(request);
  if (!req.ok) return req.response;
  const start = Date.now();
  const reply = await runJob("collect", { dry: req.dry }, async (log) => {
    const r = await runLivePipeline(
      {
        limit: Math.min(req.limit ?? aiConfig.default_limit, aiConfig.default_limit),
        since: 1,
        recheck: false,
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
