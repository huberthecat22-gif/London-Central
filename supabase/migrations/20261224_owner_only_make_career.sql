-- Temporarily restrict Career opportunity creation and management to LCFMS owner accounts only.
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
      FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.role = 'owner'
    );
$$;

REVOKE ALL ON FUNCTION public.lcfms_can_manage_recruitment() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lcfms_can_manage_recruitment() TO authenticated;
