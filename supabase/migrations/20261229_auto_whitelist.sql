-- Automatic whitelist: remembers who has been given their Discord roles,
-- and what channel permissions were before /whitelist-setup lock. Bot (service_role) only. Safe to re-run.
create table if not exists public.lcfms_role_grants (
  discord_user_id text primary key,
  granted_at timestamptz,
  last_error text,
  updated_at timestamptz not null default now()
);
create table if not exists public.lcfms_channel_backup (
  channel_id text not null,
  target_id text not null,
  previous jsonb not null,
  saved_at timestamptz not null default now(),
  primary key (channel_id, target_id)
);
alter table public.lcfms_role_grants enable row level security;
alter table public.lcfms_channel_backup enable row level security;
revoke all on public.lcfms_role_grants, public.lcfms_channel_backup from anon, authenticated;
grant select, insert, update, delete on public.lcfms_role_grants, public.lcfms_channel_backup to service_role;
