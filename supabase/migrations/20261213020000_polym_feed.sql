-- polym: the Polym bot's results feed for the Polym iOS app. No Polymarket keys
-- are ever stored here. RLS is on with no client policies: only the polym-ingest
-- and polym-app edge functions (service role) read or write these tables.

create table if not exists public.polym_auth (
  kind text primary key check (kind in ('ingest', 'view')),
  token_hash text not null,
  updated_at timestamptz not null default now()
);
comment on table public.polym_auth is 'polym: SHA-256 of the ingest token (bot -> feed) and the view token (app -> feed). Service role only.';

create table if not exists public.polym_events (
  id bigserial primary key,
  at timestamptz not null,
  mode text not null check (mode in ('dry', 'live')),
  event text not null,
  fields jsonb not null default '{}'::jsonb
);
create index if not exists polym_events_at on public.polym_events (at desc);
comment on table public.polym_events is 'polym: the bot''s audit events (checks, orders, run start/end). Fields are built by the bot itself; no keys. Service role only.';

create table if not exists public.polym_orders (
  mode text not null check (mode in ('dry', 'live')),
  seq integer not null,
  at timestamptz not null,
  plan text,
  market_slug text not null,
  intent text,
  yes_price numeric not null,
  quantity numeric not null,
  max_cost_cents integer not null,
  phase text not null,
  order_id text,
  filled numeric,
  avg_price numeric,
  settlement numeric,
  settled_at timestamptz,
  primary key (mode, seq)
);
create index if not exists polym_orders_at on public.polym_orders (at desc);
comment on table public.polym_orders is 'polym: one row per bot order (dry run or live), its fill and the market settlement (0 or 1, YES terms). Service role only.';

create table if not exists public.polym_balance (
  at timestamptz primary key,
  current_balance numeric not null,
  buying_power numeric not null
);
comment on table public.polym_balance is 'polym: live account balance snapshots read by the bot. Service role only.';

alter table public.polym_auth enable row level security;
alter table public.polym_events enable row level security;
alter table public.polym_orders enable row level security;
alter table public.polym_balance enable row level security;
revoke all on public.polym_auth, public.polym_events, public.polym_orders, public.polym_balance from anon, authenticated;
