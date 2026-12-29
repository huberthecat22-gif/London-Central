-- LCFMS Notices: approved members can read; only the Owner can add or delete. Safe to re-run.
create table if not exists public.lcfms_notices (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(trim(title)) between 1 and 160),
  body text not null default '' check (char_length(body) <= 4000),
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.lcfms_notices enable row level security;

drop policy if exists "Approved members read notices" on public.lcfms_notices;
create policy "Approved members read notices" on public.lcfms_notices
  for select to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.access_status = 'approved'));

drop policy if exists "Owner adds notices" on public.lcfms_notices;
create policy "Owner adds notices" on public.lcfms_notices
  for insert to authenticated
  with check (created_by = auth.uid() and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'owner'));

drop policy if exists "Owner deletes notices" on public.lcfms_notices;
create policy "Owner deletes notices" on public.lcfms_notices
  for delete to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'owner'));

revoke all on public.lcfms_notices from anon, authenticated;
grant select, insert, delete on public.lcfms_notices to authenticated;
