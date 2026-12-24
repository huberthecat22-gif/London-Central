-- Corrected Career access rule.
-- Avoids invalid lcfms_role enum labels such as 'admin'.
-- Users synced by the Discord bot with the specified Discord role can create Careers.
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
      FROM public.discord_recruitment_creators c
      WHERE c.role_id = '1562502975199518823'
        AND c.discord_user_id = COALESCE(
          auth.jwt()->'user_metadata'->>'provider_id',
          auth.jwt()->'user_metadata'->>'sub',
          auth.jwt()->'app_metadata'->>'provider_id'
        )
    );
$$;

REVOKE ALL ON FUNCTION public.lcfms_can_manage_recruitment() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lcfms_can_manage_recruitment() TO authenticated;
