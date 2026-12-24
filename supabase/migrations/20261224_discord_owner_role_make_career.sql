-- Temporarily allow members of the specified Discord role to create/manage Careers.
-- The Enzonic bot syncs Discord role memberships into discord_recruitment_creators.
CREATE OR REPLACE FUNCTION public.lcfms_can_manage_recruitment()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
  SELECT auth.uid() IS NOT NULL AND (
    EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.access_status = 'approved'
        AND p.role IN ('owner','admin','senior_management','management','staff')
    )
    OR EXISTS (
      SELECT 1
      FROM public.discord_recruitment_creators c
      WHERE c.role_id = '1562502975199518823'
        AND c.discord_user_id = COALESCE(
          auth.jwt()->'user_metadata'->>'provider_id',
          auth.jwt()->'user_metadata'->>'sub',
          auth.jwt()->'app_metadata'->>'provider_id'
        )
    )
  );
$$;

REVOKE ALL ON FUNCTION public.lcfms_can_manage_recruitment() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lcfms_can_manage_recruitment() TO authenticated;
