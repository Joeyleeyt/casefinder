// Applies supabase/migrations/*.sql to the Supabase Postgres database, in name order, once each.
//
// Usage: npm run db:migrate -- [--check]
//   --check  only test the connection and list what would be applied
// Needs in .env: SUPABASE_URL and CaseFinderDBPass (the database password). SUPABASE_DB_URL, if set,
// is used as the full connection string instead. Nothing secret is printed.
import { promises as fs } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { Client, type ClientConfig } from "pg";

const { values } = parseArgs({ options: { check: { type: "boolean", default: false } } });

// Supavisor session poolers (IPv4). The direct host db.<ref>.supabase.co is IPv6-only on most plans.
const REGIONS = [
  "us-east-1", "us-east-2", "us-west-1", "us-west-2", "ca-central-1", "eu-west-1", "eu-west-2", "eu-west-3",
  "eu-central-1", "eu-central-2", "eu-north-1", "ap-southeast-1", "ap-southeast-2", "ap-northeast-1",
  "ap-northeast-2", "ap-south-1", "sa-east-1",
];

function candidates(): { label: string; config: ClientConfig }[] {
  if (process.env.SUPABASE_DB_URL) return [{ label: "SUPABASE_DB_URL", config: { connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } } }];
  const url = process.env.SUPABASE_URL;
  const password = process.env.CaseFinderDBPass;
  if (!url || !password) throw new Error("Set SUPABASE_URL and CaseFinderDBPass in .env");
  const ref = new URL(url).hostname.split(".")[0];
  const ssl = { rejectUnauthorized: false };
  const out: { label: string; config: ClientConfig }[] = [
    { label: `db.${ref}.supabase.co (direct)`, config: { host: `db.${ref}.supabase.co`, port: 5432, user: "postgres", password, database: "postgres", ssl } },
  ];
  for (const prefix of ["aws-0", "aws-1"])
    for (const r of REGIONS)
      out.push({ label: `${prefix}-${r} pooler`, config: { host: `${prefix}-${r}.pooler.supabase.com`, port: 5432, user: `postgres.${ref}`, password, database: "postgres", ssl } });
  return out;
}

async function connect(): Promise<{ client: Client; label: string }> {
  const errors: string[] = [];
  for (const c of candidates()) {
    const client = new Client({ ...c.config, connectionTimeoutMillis: 8000 });
    try {
      await client.connect();
      return { client, label: c.label };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      errors.push(`${c.label}: ${msg.slice(0, 80)}`);
      await client.end().catch(() => undefined);
      // A wrong password is the same everywhere: stop instead of trying every region.
      if (/password authentication failed/i.test(msg)) break;
    }
  }
  throw new Error(`Could not connect to the database.\n  ${errors.slice(0, 4).join("\n  ")}${errors.length > 4 ? `\n  (+${errors.length - 4} more)` : ""}`);
}

async function main() {
  const { client, label } = await connect();
  console.log(`Connected via ${label}.`);
  try {
    if (!values.check) {
      await client.query("create table if not exists public._migrations (name text primary key, applied_at timestamptz not null default now())");
      await client.query("alter table public._migrations enable row level security");
    }
    const exists = (await client.query<{ t: string | null }>("select to_regclass('public._migrations')::text as t")).rows[0].t;
    const done = new Set(exists ? (await client.query<{ name: string }>("select name from public._migrations")).rows.map((r) => r.name) : []);
    const dir = path.join(process.cwd(), "supabase", "migrations");
    const files = (await fs.readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
    const todo = files.filter((f) => !done.has(f));
    console.log(`Migrations: ${files.length} in total, ${todo.length} to apply${todo.length ? `: ${todo.join(", ")}` : ""}.`);
    if (values.check) return;
    for (const f of todo) {
      const sql = await fs.readFile(path.join(dir, f), "utf8");
      await client.query("begin");
      try {
        await client.query(sql);
        await client.query("insert into public._migrations (name) values ($1)", [f]);
        await client.query("commit");
        console.log(`Applied ${f}`);
      } catch (e) {
        await client.query("rollback");
        throw new Error(`${f} failed and was rolled back: ${e instanceof Error ? e.message : e}`);
      }
    }
    const tables = await client.query<{ table_name: string; rls: boolean }>(
      `select c.relname as table_name, c.relrowsecurity as rls from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r' order by 1`,
    );
    console.log("Tables: " + tables.rows.map((t) => `${t.table_name}${t.rls ? " (RLS on)" : " (RLS OFF)"}`).join(", "));
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
