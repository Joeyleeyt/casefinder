// Checks agency press-release feeds the way the pipeline reads them (robots.txt, our User-Agent,
// 1 request/second per domain): does the feed load, is it RSS/Atom, how recent is it, and how many
// items mention a killing. No AI calls; nothing is changed.
//
// Usage:  npm run check-feeds                         every feed in config/agencies.json
//         npm run check-feeds -- --candidates f.json  candidate agencies (JSON array, see below)
//   Candidates: [{ "name", "state", "type": "police"|"sheriff"|"prosecutor", "homepage",
//                  "news_page"?, "feed_url"? }]. For each one the checker tries feed_url, the feed
//   links advertised on news_page/homepage, and a few common feed addresses (WordPress /feed/,
//   CivicPlus News Flash), and keeps the first that works.
//   Writes out/feed-check-DATE.json: every result, plus the working ones in agencies.json format.
import { promises as fs } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { agenciesConfig } from "../src/lib/config";
import { parseFeedDate } from "../src/lib/collect/dates";
import { feedLinksIn, looksLikeFeed, parseFeed } from "../src/lib/collect/feed";
import { RobotsCache } from "../src/lib/collect/fetch-article";
import { DomainLimiter, fetchWithTimeout } from "../src/lib/collect/http";
import { prefilter } from "../src/lib/pipeline/prefilter";

const { values } = parseArgs({ options: { candidates: { type: "string" }, "max-age": { type: "string", default: "60" } } });
const MAX_AGE_DAYS = Number(values["max-age"]);

interface Candidate {
  name: string;
  state: string;
  type: "police" | "sheriff" | "prosecutor";
  homepage: string;
  news_page?: string;
  feed_url?: string | null;
}
interface FeedResult {
  url: string;
  ok: boolean;
  reason: string;
  items?: number;
  newest?: string | null;
  recent30?: number;
  homicide?: number;
}

const limiter = new DomainLimiter(1000);
const robots = new RobotsCache(fetch, limiter);
const now = new Date();

async function get(url: string): Promise<{ status: number; body: string } | { error: string }> {
  try {
    if (!(await robots.allowed(url))) return { error: "robots.txt disallows" };
    await limiter.wait(url);
    const res = await fetchWithTimeout(fetch, url, { timeoutMs: 20_000 });
    return { status: res.status, body: await res.text() };
  } catch (e) {
    return { error: e instanceof Error ? e.message.slice(0, 80) : String(e) };
  }
}

async function checkFeed(url: string): Promise<FeedResult> {
  const r = await get(url);
  if ("error" in r) return { url, ok: false, reason: r.error };
  if (r.status !== 200) return { url, ok: false, reason: `HTTP ${r.status}${/cloudflare|cf-chl|just a moment/i.test(r.body) ? " (Cloudflare)" : ""}` };
  if (!looksLikeFeed(r.body)) return { url, ok: false, reason: "not RSS/Atom" };
  const entries = parseFeed(r.body);
  const dates = entries.map((e) => Date.parse(parseFeedDate(e.published, now))).filter((t) => !Number.isNaN(t));
  const newestT = dates.length ? Math.max(...dates) : null;
  const recent30 = dates.filter((t) => now.getTime() - t <= 30 * 86_400_000).length;
  const homicide = entries.filter((e) => prefilter(`${e.title}\n${e.description}`).pass).length;
  const newest = newestT ? new Date(newestT).toISOString().slice(0, 10) : null;
  const fresh = newestT !== null && now.getTime() - newestT <= MAX_AGE_DAYS * 86_400_000;
  return {
    url, ok: entries.length > 0 && fresh,
    reason: !entries.length ? "empty feed" : fresh ? "ok" : `stale (newest ${newest ?? "undated"})`,
    items: entries.length, newest, recent30, homicide,
  };
}

/** Feed URLs to try for a candidate, most specific first. */
async function feedUrlsFor(c: Candidate): Promise<string[]> {
  const urls: string[] = [];
  const add = (u: string | null | undefined) => {
    if (u && !urls.includes(u)) urls.push(u);
  };
  add(c.feed_url);
  for (const page of [c.news_page, c.homepage]) {
    if (!page) continue;
    const r = await get(page);
    if ("body" in r && r.status === 200) feedLinksIn(r.body, page).forEach(add);
  }
  const origin = new URL(c.homepage).origin;
  add(`${origin}/feed/`);
  add(`${origin}/RSSFeed.aspx?ModID=1&CID=All-newsflash.xml`);
  return urls.slice(0, 6);
}

async function main() {
  const candidates: Candidate[] = values.candidates
    ? JSON.parse(await fs.readFile(values.candidates, "utf8"))
    : agenciesConfig.agencies.map((a) => ({ ...a, feed_url: a.feed_url }));
  console.log(`Checking ${candidates.length} agenc${candidates.length === 1 ? "y" : "ies"} (fresh = newest item within ${MAX_AGE_DAYS} days)…\n`);

  const results: { candidate: Candidate; tried: FeedResult[]; best: FeedResult | null }[] = [];
  for (const c of candidates) {
    const tried: FeedResult[] = [];
    let best: FeedResult | null = null;
    const urls = values.candidates ? await feedUrlsFor(c) : [c.feed_url!];
    for (const url of urls) {
      const r = await checkFeed(url);
      tried.push(r);
      if (r.ok) {
        best = r;
        break;
      }
    }
    results.push({ candidate: c, tried, best });
    const line = best
      ? `OK   ${c.state} ${c.name}\n       ${best.url}\n       ${best.items} items, newest ${best.newest}, ${best.recent30} in 30 days, ${best.homicide} mention a killing`
      : `--   ${c.state} ${c.name}: ${tried.map((t) => `${t.reason}`).join("; ") || "no feed address to try"}`;
    console.log(line);
  }

  const working = results.filter((r) => r.best);
  console.log(`\n${working.length} of ${results.length} have a working, fresh feed.`);
  const d = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const out = path.join(process.cwd(), "out", `feed-check-${d}.json`);
  await fs.mkdir(path.dirname(out), { recursive: true });
  await fs.writeFile(
    out,
    JSON.stringify(
      {
        checked_at: now.toISOString(),
        working: working.map(({ candidate: c, best }) => ({
          name: c.name, state: c.state, type: c.type, homepage: c.homepage, feed_url: best!.url, feed_kind: "rss",
        })),
        results: results.map(({ candidate, tried }) => ({ name: candidate.name, state: candidate.state, tried })),
      },
      null,
      2,
    ),
    "utf8",
  );
  console.log(`Details: ${path.relative(process.cwd(), out)}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
