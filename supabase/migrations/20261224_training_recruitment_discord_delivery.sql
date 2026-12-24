-- LCFMS: connect Training Notices and Recruitment / Career Opportunities to Discord.
ALTER TABLE public.training_notices
  ADD COLUMN IF NOT EXISTS discord_message_id text,
  ADD COLUMN IF NOT EXISTS discord_channel_id text;

ALTER TABLE public.recruitment_opportunities
  ADD COLUMN IF NOT EXISTS discord_message_id text,
  ADD COLUMN IF NOT EXISTS discord_channel_id text;

CREATE INDEX IF NOT EXISTS recruitment_opportunities_pending_discord_idx
  ON public.recruitment_opportunities (id)
  WHERE discord_message_id IS NULL;

CREATE TABLE IF NOT EXISTS public.discord_recruitment_creators (
  discord_user_id text NOT NULL,
  role_id text NOT NULL,
  synced_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (discord_user_id, role_id)
);
ALTER TABLE public.discord_recruitment_creators ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Authenticated users can check recruitment creator membership" ON public.discord_recruitment_creators;
CREATE POLICY "Authenticated users can check recruitment creator membership"
  ON public.discord_recruitment_creators FOR SELECT TO authenticated USING (true);
GRANT SELECT ON public.discord_recruitment_creators TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.discord_recruitment_creators TO service_role;

CREATE OR REPLACE FUNCTION public.lcfms_can_manage_recruitment()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
  SELECT auth.uid() IS NOT NULL AND (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.access_status = 'approved'
        AND p.role IN ('owner','senior_management','management','staff')
    )
    OR EXISTS (
      SELECT 1 FROM public.discord_recruitment_creators c
      WHERE c.discord_user_id = COALESCE(
        auth.jwt()->'user_metadata'->>'provider_id',
        auth.jwt()->'user_metadata'->>'sub',
        auth.jwt()->'app_metadata'->>'provider_id'
      )
    )
  );
$$;
REVOKE ALL ON FUNCTION public.lcfms_can_manage_recruitment() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lcfms_can_manage_recruitment() TO authenticated;

ALTER TABLE public.recruitment_opportunities ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Approved LCFMS members can view recruitment opportunities" ON public.recruitment_opportunities;
CREATE POLICY "Approved LCFMS members can view recruitment opportunities"
  ON public.recruitment_opportunities FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.access_status = 'approved'
  ));

DROP POLICY IF EXISTS "Authorised users can create recruitment opportunities" ON public.recruitment_opportunities;
CREATE POLICY "Authorised users can create recruitment opportunities"
  ON public.recruitment_opportunities FOR INSERT TO authenticated
  WITH CHECK (created_by = auth.uid() AND public.lcfms_can_manage_recruitment());

DROP POLICY IF EXISTS "Authorised users can update recruitment opportunities" ON public.recruitment_opportunities;
CREATE POLICY "Authorised users can update recruitment opportunities"
  ON public.recruitment_opportunities FOR UPDATE TO authenticated
  USING (public.lcfms_can_manage_recruitment())
  WITH CHECK (public.lcfms_can_manage_recruitment());

DROP POLICY IF EXISTS "Authorised users can delete recruitment opportunities" ON public.recruitment_opportunities;
CREATE POLICY "Authorised users can delete recruitment opportunities"
  ON public.recruitment_opportunities FOR DELETE TO authenticated
  USING (public.lcfms_can_manage_recruitment());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.recruitment_opportunities TO authenticated;
