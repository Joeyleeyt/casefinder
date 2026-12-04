// Calls one scheduled job the way Vercel cron does (Authorization: Bearer CRON_SECRET), to test it or
// to run it by hand. Prints the job's reply.
//
// Usage:  npm run cron -- collect|recheck|digest [--dry] [--limit 10] [--url https://…]
//   --dry       collect/recheck: no AI calls, nothing saved; digest: built but not sent
//   --limit n   max items sent to AI (never above default_limit in config/ai.json)
//   --url       the app (default APP_URL, else http://localhost:3000 with `npm run dev` running)
import { parseArgs } from "node:util";

const JOBS = ["collect", "recheck", "digest"] as const;

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { dry: { type: "boolean", default: false }, limit: { type: "string" }, url: { type: "string" } },
  });
  const job = positionals[0];
  if (!JOBS.includes(job as (typeof JOBS)[number])) throw new Error(`Name a job: ${JOBS.join(", ")}`);
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) throw new Error("CRON_SECRET is not set in .env.");
  const base = (values.url || process.env.APP_URL || "http://localhost:3000").replace(/\/+$/, "");
  const qs = new URLSearchParams();
  if (values.dry) qs.set("dry", "1");
  if (values.limit) qs.set("limit", values.limit);
  const url = `${base}/api/cron/${job}${qs.size ? `?${qs}` : ""}`;
  console.log(`Calling ${url} …`);
  const res = await fetch(url, { headers: { authorization: `Bearer ${secret}` } });
  const body = await res.text();
  let reply: { ok?: boolean; summary?: string; log?: string[]; seconds?: number } | null = null;
  try {
    reply = JSON.parse(body);
  } catch {
    // not JSON: printed below as is
  }
  if (!reply) {
    console.log(`HTTP ${res.status}\n${body.slice(0, 2000)}`);
  } else {
    for (const line of reply.log ?? []) console.log(line);
    console.log(`\nHTTP ${res.status} · ${reply.ok ? "ok" : "failed"} · ${reply.seconds ?? "?"}s · ${reply.summary ?? JSON.stringify(reply)}`);
  }
  if (!res.ok) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
