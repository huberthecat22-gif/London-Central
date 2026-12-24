-- Match the signed-in Supabase Discord identity to the Discord role sync table.
-- auth.identities is the authoritative mapping between auth.uid() and Discord's provider_id.
CREATE OR REPLACE FUNCTION public.lcfms_can_manage_recruitment()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
  SELECT auth.uid() IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM auth.identities i
      JOIN public.discord_recruitment_creators c
        ON c.discord_user_id = i.provider_id
      WHERE i.user_id = auth.uid()
        AND i.provider = 'discord'
        AND c.role_id = '1562502975199518823'
    );
$$;

REVOKE ALL ON FUNCTION public.lcfms_can_manage_recruitment() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lcfms_can_manage_recruitment() TO authenticated;
