-- Puts the Owner in the member register as MR1 D. Cross. Safe to re-run.
do $$
declare
  v_discord text;
  v_count integer;
begin
  select count(*), min(coalesce(i.identity_data->>'provider_id', i.identity_data->>'sub', i.provider_id))
    into v_count, v_discord
  from public.profiles p
  join auth.identities i on i.user_id = p.id and i.provider = 'discord'
  where p.role = 'owner';
  if v_count <> 1 then
    raise exception 'Expected exactly one Owner account with Discord linked, found %', v_count;
  end if;
  if exists (select 1 from public.member_number_registry where member_number = 'MR1' and discord_user_id <> v_discord) then
    raise exception 'Member number MR1 already belongs to someone else';
  end if;

  insert into public.member_number_registry (member_number, discord_user_id)
  values ('MR1', v_discord) on conflict (member_number) do nothing;

  update public.discord_members
  set member_number = 'MR1', discord_display_name = 'D. Cross', custom_nickname = 'D. Cross',
      nickname = '[MR1] D. Cross', whitelist_status = 'approved', nickname_sync_pending = false, updated_at = now()
  where discord_user_id = v_discord;
  if not found then
    insert into public.discord_members (discord_user_id, discord_username, discord_display_name, custom_nickname,
      member_number, nickname, whitelist_status, nickname_sync_pending)
    values (v_discord, 'D. Cross', 'D. Cross', 'D. Cross', 'MR1', '[MR1] D. Cross', 'approved', false);
  end if;

  update public.profiles set display_name = '[MR1] D. Cross' where role = 'owner';
end $$;
