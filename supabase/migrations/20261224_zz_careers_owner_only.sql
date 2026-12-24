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
