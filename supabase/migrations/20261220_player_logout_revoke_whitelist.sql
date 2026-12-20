-- Let an approved Discord-whitelisted player voluntarily revoke their own access when logging out.
-- Staff accounts are not affected. The user must submit a fresh whitelist application to regain player access.
create or replace function public.lcfms_player_logout_and_revoke()
returns void
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_discord_id text;
  v_role text;
begin
  if auth.uid() is null
     or coalesce(auth.jwt()->'app_metadata'->>'provider','') <> 'discord' then
    raise exception 'Please sign in with your verified Discord account.';
  end if;

  v_discord_id := coalesce(
    auth.jwt()->'user_metadata'->>'provider_id',
    auth.jwt()->'user_metadata'->>'sub'
  );

  if v_discord_id is null or v_discord_id !~ '^[0-9]{17,20}$' then
    raise exception 'Could not verify your Discord account ID.';
  end if;

  select p.role into v_role
    from public.profiles p
   where p.id = auth.uid()
     and p.discord_user_id = v_discord_id
   for update;

  if not found then
    raise exception 'Your LCFMS profile could not be verified.';
  end if;

  -- Staff and owner logouts remain ordinary sign-outs.
  if v_role <> 'player' then
    return;
  end if;

  update public.whitelist_applications
     set status = 'rejected',
         reviewed_by = null,
         reviewed_at = now(),
         review_note = 'Member chose to log out and revoke their whitelist access. A new application is required.'
   where discord_user_id = v_discord_id
     and status = 'approved';

  update public.whitelist_access
     set is_whitelisted = false,
         updated_at = now()
   where discord_user_id = v_discord_id;

  update public.discord_members
     set whitelist_status = 'rejected',
         updated_at = now()
   where discord_user_id = v_discord_id;

  update public.profiles
     set access_status = 'revoked'
   where id = auth.uid()
     and discord_user_id = v_discord_id
     and role = 'player';
end;
$$;

revoke all on function public.lcfms_player_logout_and_revoke() from public, anon;
grant execute on function public.lcfms_player_logout_and_revoke() to authenticated;
