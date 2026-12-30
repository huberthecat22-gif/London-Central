-- /whitelist-setup cleanup: remembers which roles were taken from each person, so they can be put back.
create table if not exists public.lcfms_role_backup (
  discord_user_id text primary key,
  role_ids jsonb not null,
  removed_at timestamptz not null default now()
);
alter table public.lcfms_role_backup enable row level security;
revoke all on public.lcfms_role_backup from anon, authenticated;
grant select, insert, update, delete on public.lcfms_role_backup to service_role;
