-- Let the Owner AND holders of two Discord roles CREATE career opportunities.
-- Editing, closing and deleting stay Owner-only. Safe to re-run.

create or replace function public.lcfms_can_create_recruitment()
returns boolean
language sql stable security definer
set search_path = public, auth, pg_temp
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'owner'
  ) or exists (
    select 1
    from public.profiles p
    join auth.identities i on i.user_id = p.id and i.provider = 'discord'
    join public.discord_recruitment_creators c on c.discord_user_id = i.provider_id
    where p.id = auth.uid()
      and p.access_status = 'approved'
      and c.role_id in ('1584267199839993866', '1562229509791678514')
  );
$$;
revoke all on function public.lcfms_can_create_recruitment() from public, anon;
grant execute on function public.lcfms_can_create_recruitment() to authenticated;

-- Replace the Owner-only limit on creating.
drop policy if exists "Careers insert owner only" on public.recruitment_opportunities;
drop policy if exists "Careers insert allowed creators only" on public.recruitment_opportunities;
create policy "Careers insert allowed creators only" on public.recruitment_opportunities
  as restrictive for insert to authenticated
  with check (created_by = auth.uid() and public.lcfms_can_create_recruitment());

drop policy if exists "Careers allowed creators can create" on public.recruitment_opportunities;
create policy "Careers allowed creators can create" on public.recruitment_opportunities
  for insert to authenticated
  with check (created_by = auth.uid() and public.lcfms_can_create_recruitment());
