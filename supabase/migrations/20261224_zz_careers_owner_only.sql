-- For now, only the LCFMS Owner can create, edit or delete Career opportunities. Safe to re-run.
-- Restrictive policies apply on top of every other policy, so no older or later rule can widen access.
-- (The Discord bot uses the service role and is not affected.)
drop policy if exists "Careers insert owner only" on public.recruitment_opportunities;
create policy "Careers insert owner only" on public.recruitment_opportunities
  as restrictive for insert to authenticated
  with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'owner'));

drop policy if exists "Careers update owner only" on public.recruitment_opportunities;
create policy "Careers update owner only" on public.recruitment_opportunities
  as restrictive for update to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'owner'));

drop policy if exists "Careers delete owner only" on public.recruitment_opportunities;
create policy "Careers delete owner only" on public.recruitment_opportunities
  as restrictive for delete to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'owner'));

-- Allow the Owner to save. Without this, an older permission rule can still reject the Owner.
create or replace function public.lcfms_can_manage_recruitment()
returns boolean
language sql stable security definer
set search_path = public, auth, pg_temp
as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'owner');
$$;
revoke all on function public.lcfms_can_manage_recruitment() from public, anon;
grant execute on function public.lcfms_can_manage_recruitment() to authenticated;

grant select, insert, update, delete on public.recruitment_opportunities to authenticated;
do $$
declare seq text := pg_get_serial_sequence('public.recruitment_opportunities', 'id');
begin
  if seq is not null then execute format('grant usage, select on sequence %s to authenticated', seq); end if;
end $$;

drop policy if exists "Careers owner can create" on public.recruitment_opportunities;
create policy "Careers owner can create" on public.recruitment_opportunities
  for insert to authenticated with check (public.lcfms_can_manage_recruitment());

drop policy if exists "Careers owner can edit" on public.recruitment_opportunities;
create policy "Careers owner can edit" on public.recruitment_opportunities
  for update to authenticated using (public.lcfms_can_manage_recruitment()) with check (public.lcfms_can_manage_recruitment());

drop policy if exists "Careers owner can delete" on public.recruitment_opportunities;
create policy "Careers owner can delete" on public.recruitment_opportunities
  for delete to authenticated using (public.lcfms_can_manage_recruitment());
