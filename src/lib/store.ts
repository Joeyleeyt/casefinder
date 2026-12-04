// Where the store lives.
//   DATA_MODE=demo → .data/demo.json, seeded with the invented mock cases. Always a local file.
//   DATA_MODE=live → (the default) filled only by `npm run pipeline`:
//     Supabase tables when SUPABASE_URL and SUPABASE_SECRET_KEY are set (see store-supabase.ts),
//     else .data/live.json. STORE=file forces the JSON file.
import { promises as fs } from "node:fs";
import path from "node:path";
import { mockBatch, runPipeline } from "./pipeline/run";
import { readSupabaseStore, supabaseConfigured, writeSupabaseStore, type Collection } from "./store-supabase";
export type { Collection } from "./store-supabase";
import type { Store } from "./types";

export type DataMode = "demo" | "live";
export type Backend = "file" | "supabase";

const STORE_VERSION = 1;

export function dataMode(): DataMode {
  return process.env.DATA_MODE === "demo" ? "demo" : "live";
}

export function storeBackend(mode: DataMode = dataMode()): Backend {
  if (mode === "demo" || process.env.STORE === "file") return "file";
  return supabaseConfigured() ? "supabase" : "file";
}

function fileFor(mode: DataMode): string {
  return path.join(process.cwd(), ".data", `${mode}.json`);
}

export function emptyStore(): Store {
  return { version: STORE_VERSION, cases: [], items: [], runs: [], audit_log: [], blocked_keys: [] };
}

/** Demo only: rebuilds the store from the mock items. */
export async function seedStore(): Promise<Store> {
  const store = emptyStore();
  await runPipeline(store, mockBatch("initial"));
  await writeStore(store, "demo");
  return store;
}

// Several components read at once on the first request; seed only once.
let seeding: Promise<Store> | null = null;

/** `parts`: read only these collections (Supabase; the result is then read-only). The file is always read whole. */
export async function readStore(mode: DataMode = dataMode(), parts?: readonly Collection[]): Promise<Store> {
  if (storeBackend(mode) === "supabase") return readSupabaseStore(STORE_VERSION, parts);
  return readFileStore(mode);
}

/** The JSON file, whatever STORE says (used by the one-time import). */
export async function readFileStore(mode: DataMode): Promise<Store> {
  try {
    const store = JSON.parse(await fs.readFile(fileFor(mode), "utf8")) as Store;
    if (store.version === STORE_VERSION) return store;
  } catch {
    // missing or unreadable: fall through
  }
  if (mode === "live") return emptyStore(); // never seeded with mock data
  seeding ??= seedStore().finally(() => {
    seeding = null;
  });
  return structuredClone(await seeding);
}

export async function writeStore(store: Store, mode: DataMode = dataMode()): Promise<void> {
  if (storeBackend(mode) === "supabase") {
    await writeSupabaseStore(store);
    return;
  }
  const file = fileFor(mode);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(store, null, 2), "utf8");
  await fs.rename(tmp, file);
}

/**
 * Read → change → write, one at a time within this process. Across processes (pipeline and app)
 * the Supabase backend writes only changed rows, so a write never undoes another process's rows;
 * two writers changing the same case at once is still last-write-wins.
 */
let queue: Promise<unknown> = Promise.resolve();
export function mutateStore<T>(fn: (store: Store) => T | Promise<T>, mode: DataMode = dataMode()): Promise<T> {
  const next = queue.then(async () => {
    const store = await readStore(mode);
    const result = await fn(store);
    await writeStore(store, mode);
    return result;
  });
  queue = next.catch(() => undefined);
  return next;
}
