-- LCFMS: only the Owner and holders of the Discord "Whitelister" role can see,
-- accept or reject whitelist applications. The bot keeps discord_whitelist_reviewers up to date.
create or replace function public.lcfms_can_review_whitelist()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.access_status = 'approved'
      and (
        p.role = 'owner'
        or p.discord_user_id = '960821533922705408'
        or exists (
          select 1
          from public.discord_whitelist_reviewers r
          where r.discord_user_id = p.discord_user_id
            and r.role_id = '1582116189793161256'
        )
      )
  );
$$;

revoke all on function public.lcfms_can_review_whitelist() from public, anon;
grant execute on function public.lcfms_can_review_whitelist() to authenticated;

-- Forget people who held the old reviewer role.
delete from public.discord_whitelist_reviewers where role_id <> '1582116189793161256';
