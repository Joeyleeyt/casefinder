// How long each Supabase read takes (for tuning page speed). Read-only.
// Usage: npm run db:timing
import { readSupabaseStore, supabaseConfigured, ALL_COLLECTIONS } from "../src/lib/store-supabase";

async function main() {
  if (!supabaseConfigured()) throw new Error("Supabase is not configured in .env");
  for (const c of ALL_COLLECTIONS) {
    const t = Date.now();
    const s = await readSupabaseStore(1, [c]);
    const list = s[c] as unknown[];
    console.log(`${c.padEnd(13)} ${String(list.length).padStart(4)} rows  ${(JSON.stringify(list).length / 1e6).toFixed(2)} MB  ${Date.now() - t} ms`);
  }
  const t = Date.now();
  await readSupabaseStore(1);
  console.log(`everything at once: ${Date.now() - t} ms`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
