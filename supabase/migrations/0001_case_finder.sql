-- Case Finder store: one table per collection of the old .data/live.json, each row the JSON object
-- the app already uses (same shapes as src/lib/types.ts). Applied by `npm run db:migrate`.
-- Row Level Security is on with no policies: the publishable (browser) key can read nothing.
-- Only the server, with the secret key, reads and writes.

create table if not exists public.cases (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.items (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.runs (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

-- Append-only, in the order written (spec section 16: every extraction, score change and edit).
create table if not exists public.audit_log (
  seq bigint generated always as identity primary key,
  data jsonb not null,
  created_at timestamptz not null default now()
);

-- Acquitted / dismissed cases: only a one-way key, never names.
create table if not exists public.blocked_keys (
  seq bigint generated always as identity primary key,
  data jsonb not null,
  created_at timestamptz not null default now()
);

alter table public.cases enable row level security;
alter table public.items enable row level security;
alter table public.runs enable row level security;
alter table public.audit_log enable row level security;
alter table public.blocked_keys enable row level security;

-- The audit log is append-only for everyone except the table owner.
revoke update, delete, truncate on public.audit_log from anon, authenticated, service_role;
