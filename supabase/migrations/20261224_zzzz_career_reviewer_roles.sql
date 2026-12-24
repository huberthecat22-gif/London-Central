-- Allow the listed Discord career-reviewer roles to review applications.
-- Reviewers may view applications, update application status and add comments.
-- Career creation, editing and deletion remain Owner-only.
-- Safe to re-run.

CREATE OR REPLACE FUNCTION public.lcfms_can_review_recruitment()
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
        AND p.access_status = 'approved'
    )
    AND (
      EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = auth.uid()
          AND p.role IN ('owner','senior_management','management','staff')
      )
      OR EXISTS (
        SELECT 1
        FROM auth.identities i
        JOIN public.discord_recruitment_creators c
          ON c.discord_user_id = i.provider_id
        WHERE i.user_id = auth.uid()
          AND i.provider = 'discord'
          AND c.role_id IN (
      '1568038975204233287',
      '1568038914722365470',
      '1568038876495347854',
      '1568038833000423444',
      '1568038735730184243',
      '1568038675181346837',
      '1568038612115783730',
      '1568038554406486087',
      '1568038490451611648',
      '1568038441512607814',
      '1568038368003235901',
      '1568038315251212419',
      '1568038233336455299',
      '1568037960304173217'
          )
      )
    );
$$;

REVOKE ALL ON FUNCTION public.lcfms_can_review_recruitment() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lcfms_can_review_recruitment() TO authenticated;

-- Reviewers can see applications belonging to the career they open.
DROP POLICY IF EXISTS "Career reviewers read applications" ON public.recruitment_applications;
CREATE POLICY "Career reviewers read applications"
  ON public.recruitment_applications
  FOR SELECT TO authenticated
  USING (
    applicant_id = auth.uid()
    OR public.lcfms_can_review_recruitment()
  );

-- Reviewers can change an application's status. Restrict the column grant
-- so this does not also permit changing applicant details or submitted answers.
REVOKE UPDATE ON public.recruitment_applications FROM authenticated;
GRANT UPDATE (status) ON public.recruitment_applications TO authenticated;

DROP POLICY IF EXISTS "Career reviewers update application status" ON public.recruitment_applications;
CREATE POLICY "Career reviewers update application status"
  ON public.recruitment_applications
  FOR UPDATE TO authenticated
  USING (public.lcfms_can_review_recruitment())
  WITH CHECK (public.lcfms_can_review_recruitment());

-- Reviewers can read comments and add their own comments.
DROP POLICY IF EXISTS "Reviewers and the applicant read comments" ON public.recruitment_application_comments;
CREATE POLICY "Reviewers and the applicant read comments"
  ON public.recruitment_application_comments
  FOR SELECT TO authenticated
  USING (
    public.lcfms_can_review_recruitment()
    OR EXISTS (
      SELECT 1
      FROM public.recruitment_applications a
      WHERE a.id = application_id
        AND a.applicant_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Reviewers add comments" ON public.recruitment_application_comments;
CREATE POLICY "Reviewers add comments"
  ON public.recruitment_application_comments
  FOR INSERT TO authenticated
  WITH CHECK (
    author_id = auth.uid()
    AND public.lcfms_can_review_recruitment()
  );

GRANT SELECT, INSERT ON public.recruitment_application_comments TO authenticated;
