// Supabase backend for the live store (tables from supabase/migrations/0001_case_finder.sql).
// Reads the whole store like the JSON file did; writes only what changed since it was read:
//   cases / items / runs  → upsert changed rows, delete removed ones (by id)
//   audit_log / blocked_keys → append-only: new entries are inserted, nothing is ever rewritten
// So the pipeline (a separate process) and the review app no longer overwrite each other's work.
// Server-only: uses SUPABASE_SECRET_KEY, which bypasses RLS. Never import this from client code.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Store } from "./types";

const PAGE = 1000;
const WRITE_CHUNK = 50;
const KEYED = ["cases", "items", "runs"] as const;
const APPEND = ["audit_log", "blocked_keys"] as const;
type Keyed = (typeof KEYED)[number];
type Append = (typeof APPEND)[number];

interface Snapshot {
  rows: Record<Keyed, Map<string, string>>;
  lengths: Record<Append, number>;
}

/** What each store object looked like when it was read, so a write sends only the changes. */
const snapshots = new WeakMap<Store, Snapshot>();

/** JSON with object keys sorted: Postgres jsonb reorders keys, so plain JSON.stringify would see changes that aren't. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_k, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, (v as Record<string, unknown>)[k]]))
      : v,
  );
}

let client: SupabaseClient | null = null;
function db(): SupabaseClient {
  if (client) return client;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error("SUPABASE_URL and SUPABASE_SECRET_KEY must be set to use the Supabase store");
  client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return client;
}

export function supabaseConfigured(): boolean {
  return !!process.env.SUPABASE_URL && !!process.env.SUPABASE_SECRET_KEY;
}

async function readAll<T>(table: string, orderBy: string): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db().from(table).select("data").order(orderBy).range(from, from + PAGE - 1);
    if (error) throw new Error(`Supabase read ${table}: ${error.message}`);
    out.push(...(data as { data: T }[]).map((r) => r.data));
    if (data.length < PAGE) return out;
  }
}

export type Collection = Keyed | Append;
export const ALL_COLLECTIONS: readonly Collection[] = [...KEYED, ...APPEND];

/** Stores read with only some collections: for display only, they can never be written back. */
const partial = new WeakSet<Store>();

/**
 * Reads the store. With `parts`, only those collections are fetched (the rest are empty) and the
 * result is read-only: writing it would otherwise delete the collections that were left out.
 */
export async function readSupabaseStore(version: number, parts: readonly Collection[] = ALL_COLLECTIONS): Promise<Store> {
  const want = (c: Collection) => parts.includes(c);
  const get = <T>(c: Collection, order: string): Promise<T[]> => (want(c) ? readAll<T>(c, order) : Promise.resolve([]));
  const [cases, items, runs, audit_log, blocked_keys] = await Promise.all([
    get<Store["cases"][number]>("cases", "id"),
    get<Store["items"][number]>("items", "id"),
    get<Store["runs"][number]>("runs", "id"),
    get<Store["audit_log"][number]>("audit_log", "seq"),
    get<Store["blocked_keys"][number]>("blocked_keys", "seq"),
  ]);
  // Runs are shown in the order they happened.
  runs.sort((a, b) => a.started_at.localeCompare(b.started_at));
  const store: Store = { version, cases, items, runs, audit_log, blocked_keys };
  if (ALL_COLLECTIONS.some((c) => !want(c))) {
    partial.add(store);
    return store;
  }
  snapshots.set(store, {
    rows: {
      cases: new Map(cases.map((r) => [r.id, canonicalJson(r)])),
      items: new Map(items.map((r) => [r.id, canonicalJson(r)])),
      runs: new Map(runs.map((r) => [r.id, canonicalJson(r)])),
    },
    lengths: { audit_log: audit_log.length, blocked_keys: blocked_keys.length },
  });
  return store;
}

async function chunked<T>(rows: T[], fn: (chunk: T[]) => Promise<void>): Promise<void> {
  for (let i = 0; i < rows.length; i += WRITE_CHUNK) await fn(rows.slice(i, i + WRITE_CHUNK));
}

/** Counts of rows written, for logs and tests. */
export interface WriteStats {
  upserted: number;
  deleted: number;
  appended: number;
}

/**
 * Writes the changes since `store` was read. A store that was not read from Supabase (e.g. the
 * one-time import) is compared with what is in the database now.
 */
export async function writeSupabaseStore(store: Store): Promise<WriteStats> {
  if (partial.has(store)) throw new Error("This store was read with only some collections and cannot be written back");
  const snap = snapshots.get(store) ?? (await currentSnapshot());
  const stats: WriteStats = { upserted: 0, deleted: 0, appended: 0 };
  const now = new Date().toISOString();

  for (const table of KEYED) {
    const before = snap.rows[table];
    const rows = store[table] as { id: string }[];
    const seen = new Set<string>();
    const changed: { id: string; data: unknown; updated_at: string }[] = [];
    for (const r of rows) {
      seen.add(r.id);
      const json = canonicalJson(r);
      if (before.get(r.id) !== json) changed.push({ id: r.id, data: r, updated_at: now });
    }
    const removed = [...before.keys()].filter((id) => !seen.has(id));
    await chunked(changed, async (c) => {
      const { error } = await db().from(table).upsert(c, { onConflict: "id" });
      if (error) throw new Error(`Supabase write ${table}: ${error.message}`);
    });
    await chunked(removed, async (c) => {
      const { error } = await db().from(table).delete().in("id", c);
      if (error) throw new Error(`Supabase delete ${table}: ${error.message}`);
    });
    stats.upserted += changed.length;
    stats.deleted += removed.length;
  }

  for (const table of APPEND) {
    const list = store[table] as unknown[];
    const from = snap.lengths[table];
    if (list.length < from) throw new Error(`${table} is append-only: ${from - list.length} entries would be lost`);
    const fresh = list.slice(from).map((data) => ({ data }));
    await chunked(fresh, async (c) => {
      const { error } = await db().from(table).insert(c);
      if (error) throw new Error(`Supabase append ${table}: ${error.message}`);
    });
    stats.appended += fresh.length;
  }

  // The store now matches the database: later writes of the same object send only newer changes.
  snapshots.set(store, {
    rows: {
      cases: new Map(store.cases.map((r) => [r.id, canonicalJson(r)])),
      items: new Map(store.items.map((r) => [r.id, canonicalJson(r)])),
      runs: new Map(store.runs.map((r) => [r.id, canonicalJson(r)])),
    },
    lengths: { audit_log: store.audit_log.length, blocked_keys: store.blocked_keys.length },
  });
  return stats;
}

async function currentSnapshot(): Promise<Snapshot> {
  const s = await readSupabaseStore(0);
  return snapshots.get(s)!;
}
