-- Security fix: training/recruitment management must not trust user_metadata (users can edit it).
-- Access now comes from the real Discord identity (auth.identities) matched against the access tables
-- that the Discord bot keeps in sync (discord_training_notice_creators / discord_recruitment_creators).
-- Safe to re-run.

create or replace function public.lcfms_can_manage_training()
returns boolean
language sql stable security definer
set search_path = public, auth, pg_temp
as $$
  select exists (
    select 1
    from public.discord_training_notice_creators c
    join auth.identities i on i.user_id = auth.uid() and i.provider = 'discord'
     and (i.provider_id = c.discord_user_id
          or i.identity_data->>'provider_id' = c.discord_user_id
          or i.identity_data->>'sub' = c.discord_user_id)
  );
$$;
revoke all on function public.lcfms_can_manage_training() from public, anon;
grant execute on function public.lcfms_can_manage_training() to authenticated;

create or replace function public.lcfms_can_manage_recruitment()
returns boolean
language sql stable security definer
set search_path = public, auth, pg_temp
as $$
  select exists (
    select 1
    from public.discord_recruitment_creators c
    join auth.identities i on i.user_id = auth.uid() and i.provider = 'discord'
     and (i.provider_id = c.discord_user_id
          or i.identity_data->>'provider_id' = c.discord_user_id
          or i.identity_data->>'sub' = c.discord_user_id)
  );
$$;
grant execute on function public.lcfms_can_manage_recruitment() to authenticated;

-- Remove every training_notices policy that relies on user_metadata, then add safe ones.
do $$
declare p record;
begin
  for p in
    select policyname from pg_policies
    where schemaname = 'public' and tablename = 'training_notices'
      and (coalesce(qual,'') ilike '%user_metadata%' or coalesce(with_check,'') ilike '%user_metadata%'
           or coalesce(qual,'') ilike '%app_metadata%' or coalesce(with_check,'') ilike '%app_metadata%')
  loop
    execute format('drop policy %I on public.training_notices', p.policyname);
  end loop;
end $$;

drop policy if exists "Training managers can publish training notices" on public.training_notices;
create policy "Training managers can publish training notices" on public.training_notices
  for insert to authenticated
  with check (created_by = auth.uid() and public.lcfms_can_manage_training());

drop policy if exists "Training managers can delete training notices" on public.training_notices;
create policy "Training managers can delete training notices" on public.training_notices
  for delete to authenticated
  using (public.lcfms_can_manage_training());
