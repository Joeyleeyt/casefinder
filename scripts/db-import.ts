// One-time copy of .data/live.json into the Supabase tables, then a check that what is in the
// database is identical and that the publishable (browser) key cannot read any of it.
//
// Usage: npm run db:import -- [--force]
//   Refuses when the tables already hold cases, unless --force (then rows are upserted by id and
//   only audit entries / blocked keys beyond those already stored are added).
// The JSON file is left as it is, as a backup.
import { parseArgs } from "node:util";
import { createClient } from "@supabase/supabase-js";
import { readFileStore } from "../src/lib/store";
import { canonicalJson, readSupabaseStore, supabaseConfigured, writeSupabaseStore } from "../src/lib/store-supabase";
import type { Store } from "../src/lib/types";

const { values } = parseArgs({ options: { force: { type: "boolean", default: false } } });
const COLLECTIONS = ["cases", "items", "runs", "audit_log", "blocked_keys"] as const;

function sorted(store: Store, k: (typeof COLLECTIONS)[number]): string[] {
  const list = store[k] as unknown[];
  const json = list.map((x) => canonicalJson(x));
  // Keyed tables come back ordered by id; append-only ones keep their order.
  return k === "audit_log" || k === "blocked_keys" ? json : json.sort();
}

async function main() {
  if (!supabaseConfigured()) throw new Error("SUPABASE_URL and SUPABASE_SECRET_KEY must be set in .env");
  const local = await readFileStore("live");
  console.log(`.data/live.json: ${COLLECTIONS.map((k) => `${(local[k] as unknown[]).length} ${k}`).join(", ")}`);
  if (!local.cases.length) throw new Error(".data/live.json has no cases (missing file?). Nothing imported.");

  const before = await readSupabaseStore(local.version);
  if (before.cases.length && !values.force) {
    throw new Error(`Supabase already holds ${before.cases.length} cases. Use --force to merge the file in anyway.`);
  }
  const t0 = Date.now();
  const stats = await writeSupabaseStore(local);
  console.log(`Written in ${((Date.now() - t0) / 1000).toFixed(1)} s: ${stats.upserted} rows upserted, ${stats.appended} log entries appended.`);

  const after = await readSupabaseStore(local.version);
  let ok = true;
  for (const k of COLLECTIONS) {
    const a = sorted(local, k);
    const b = sorted(after, k);
    const same = a.length === b.length && a.every((x, i) => x === b[i]);
    if (!same) ok = false;
    console.log(`  ${k.padEnd(13)} file ${String(a.length).padStart(4)} · database ${String(b.length).padStart(4)} · ${same ? "identical" : "DIFFERENT"}`);
  }

  // RLS check: the browser key must see nothing.
  const pub = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (pub) {
    const anon = createClient(process.env.SUPABASE_URL!, pub, { auth: { persistSession: false } });
    const leaks: string[] = [];
    for (const k of COLLECTIONS) {
      const { data, error } = await anon.from(k).select("*").limit(1);
      if (!error && data && data.length) leaks.push(k);
    }
    console.log(leaks.length ? `WARNING: the publishable key can read ${leaks.join(", ")}` : "Publishable key reads nothing (RLS works).");
    if (leaks.length) ok = false;
  }
  if (!ok) process.exit(1);
  console.log("Import complete. The app and scripts now use Supabase (STORE=file switches back to the JSON file).");
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
