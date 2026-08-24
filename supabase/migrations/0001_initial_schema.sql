-- openGym schema for the Vercel deployment: a faithful port of the JSON-file
-- storage in api/server.js. All access is server-side via the service_role key
-- (bypasses RLS). RLS is enabled with no policies so the public/anon key cannot
-- read or write anything. This migration is already applied to the provisioned
-- Supabase project; it is kept here so the schema is reproducible.

create table if not exists public.users (
  id            text primary key,
  name          text not null,
  created       timestamptz not null default now(),
  disabled      boolean not null default false,
  admin         boolean not null default false,
  sv            integer not null default 0,          -- session version (sign-out-everywhere)
  invited_by    text,
  last_reminder text                                  -- YYYY-MM-DD of last fired day-reminder
);

create table if not exists public.creds (
  id         text primary key,                        -- credential id (base64url)
  user_id    text not null references public.users(id) on delete cascade,
  public_key text not null,                            -- base64url COSE key
  counter    bigint not null default 0,
  transports jsonb not null default '[]'::jsonb
);
create index if not exists creds_user_id_idx on public.creds(user_id);

create table if not exists public.subs (
  endpoint text primary key,                          -- web-push endpoint
  user_id  text not null references public.users(id) on delete cascade,
  keys     jsonb not null,                            -- { p256dh, auth }
  created  timestamptz not null default now()
);
create index if not exists subs_user_id_idx on public.subs(user_id);

create table if not exists public.invites (
  code       text primary key,
  note       text,
  created_by text,
  created    timestamptz not null default now(),
  used_by    text,
  used_at    timestamptz,
  revoked    boolean not null default false
);

-- Per-user state blob: everything the frontend syncs (plan, workouts, bodyweight, settings).
create table if not exists public.states (
  user_id text primary key references public.users(id) on delete cascade,
  state   jsonb not null default '{}'::jsonb,
  ts      bigint                                      -- client _ts of last sync
);

-- WebAuthn challenges: previously an in-memory Map with a 5-min TTL.
create table if not exists public.challenges (
  cid       text primary key,
  challenge text not null,
  name      text,
  uid       text,
  code      text,
  exp       bigint not null                           -- epoch ms expiry
);
create index if not exists challenges_exp_idx on public.challenges(exp);

-- Live "training now" presence for the admin dashboard: previously in-memory.
create table if not exists public.presence (
  user_id    text primary key,
  data       jsonb not null,
  updated_at bigint not null                          -- epoch ms of last heartbeat
);

alter table public.users      enable row level security;
alter table public.creds      enable row level security;
alter table public.subs       enable row level security;
alter table public.invites    enable row level security;
alter table public.states     enable row level security;
alter table public.challenges enable row level security;
alter table public.presence   enable row level security;
