// Telegram digest, every other Monday after the re-check (vercel.json + cron_min_gap_hours): Ready cases scoring at least
// thresholds.digest (config/scoring.json) that no earlier digest listed. `?dry=1` builds it without sending.
import { cronRequest, cronResponse, runJob } from "@/lib/jobs/cron";
import { prepareDigest, sendDigest } from "@/lib/jobs/digest";

export const maxDuration = 60;

export async function GET(request: Request) {
  const req = cronRequest(request);
  if (!req.ok) return req.response;
  const reply = await runJob("digest", { dry: req.dry }, async (log) => {
    const d = await prepareDigest();
    log(`${d.cases.length} case(s) to list, ${d.parts} Telegram message(s). Links point to ${d.appUrl}.`);
    if (req.dry) return { ok: true, summary: `Dry run: the digest would list ${d.cases.length} case(s). Nothing sent.` };
    const sent = await sendDigest(d);
    return { ok: true, summary: `Sent ${sent} message(s) listing ${d.cases.length} case(s).` };
  });
  return cronResponse(reply);
}
