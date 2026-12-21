-- LCFMS training sign-up page: store the member-entered name and collar number.
ALTER TABLE public.training_notice_signups
  ADD COLUMN IF NOT EXISTS attendee_name text,
  ADD COLUMN IF NOT EXISTS collar_number text;

CREATE OR REPLACE FUNCTION public.lcfms_training_web_signup(
  p_training_notice_id uuid,
  p_attendee_name text,
  p_collar_number text
) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_discord_id text;
  v_discord_username text;
  v_role text;
  v_max integer;
  v_count integer;
BEGIN
  IF auth.uid() IS NULL OR COALESCE(auth.jwt()->'app_metadata'->>'provider','') <> 'discord' THEN
    RAISE EXCEPTION 'Sign in with your Discord account first.';
  END IF;
  v_discord_id := COALESCE(auth.jwt()->'user_metadata'->>'provider_id',auth.jwt()->'user_metadata'->>'sub');
  v_discord_username := COALESCE(auth.jwt()->'user_metadata'->>'full_name',auth.jwt()->'user_metadata'->>'name','LCFMS member');
  IF v_discord_id IS NULL OR v_discord_id !~ '^[0-9]{17,20}$' THEN
    RAISE EXCEPTION 'Your Discord account could not be verified.';
  END IF;
  IF p_attendee_name IS NULL OR p_attendee_name !~ '^[A-Z]\.[A-Za-z''-]+$' THEN
    RAISE EXCEPTION 'Enter your name as a capital initial, dot, then surname, with no spaces (for example J.Smith).';
  END IF;
  IF p_collar_number IS NULL OR p_collar_number !~ '^[0-9]{1,4}[A-Za-z]?$' THEN
    RAISE EXCEPTION 'Enter up to 4 digits, with an optional command-rank letter (for example 322L).';
  END IF;
  SELECT role INTO v_role FROM public.profiles
   WHERE id=auth.uid() AND discord_user_id=v_discord_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Your LCFMS account could not be verified.'; END IF;
  IF v_role IN ('player','member') AND NOT EXISTS (
    SELECT 1 FROM public.whitelist_applications
     WHERE discord_user_id=v_discord_id AND status='approved'
  ) THEN
    RAISE EXCEPTION 'Only approved LCFMS members can register for training.';
  END IF;
  SELECT maximum_trainees INTO v_max FROM public.training_notices
   WHERE id=p_training_notice_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF EXISTS (SELECT 1 FROM public.training_notice_signups
      WHERE training_notice_id=p_training_notice_id AND discord_user_id=v_discord_id) THEN
    RETURN 'already_signed_up';
  END IF;
  SELECT count(*) INTO v_count FROM public.training_notice_signups
   WHERE training_notice_id=p_training_notice_id;
  IF v_max IS NOT NULL AND v_count >= v_max THEN RETURN 'full'; END IF;
  INSERT INTO public.training_notice_signups
    (training_notice_id,discord_user_id,discord_username,attendee_name,collar_number)
  VALUES (p_training_notice_id,v_discord_id,v_discord_username,p_attendee_name,p_collar_number);
  RETURN 'signed_up';
END;
$$;

CREATE OR REPLACE FUNCTION public.lcfms_training_web_withdraw(p_training_notice_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE v_discord_id text;
BEGIN
  IF auth.uid() IS NULL OR COALESCE(auth.jwt()->'app_metadata'->>'provider','') <> 'discord' THEN
    RAISE EXCEPTION 'Sign in with your Discord account first.';
  END IF;
  v_discord_id := COALESCE(auth.jwt()->'user_metadata'->>'provider_id',auth.jwt()->'user_metadata'->>'sub');
  IF v_discord_id IS NULL OR v_discord_id !~ '^[0-9]{17,20}$' THEN
    RAISE EXCEPTION 'Your Discord account could not be verified.';
  END IF;
  DELETE FROM public.training_notice_signups
   WHERE training_notice_id=p_training_notice_id AND discord_user_id=v_discord_id;
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.lcfms_training_web_signup(uuid,text,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lcfms_training_web_withdraw(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lcfms_training_web_signup(uuid,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.lcfms_training_web_withdraw(uuid) TO authenticated;


CREATE OR REPLACE FUNCTION public.lcfms_training_web_status(p_training_notice_id uuid)
RETURNS TABLE(signup_count integer, is_signed_up boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE v_discord_id text;
BEGIN
  IF auth.uid() IS NULL OR COALESCE(auth.jwt()->'app_metadata'->>'provider','') <> 'discord' THEN
    RETURN QUERY SELECT (SELECT count(*)::integer FROM public.training_notice_signups WHERE training_notice_id=p_training_notice_id), false;
    RETURN;
  END IF;
  v_discord_id := COALESCE(auth.jwt()->'user_metadata'->>'provider_id',auth.jwt()->'user_metadata'->>'sub');
  RETURN QUERY SELECT
    (SELECT count(*)::integer FROM public.training_notice_signups WHERE training_notice_id=p_training_notice_id),
    EXISTS(SELECT 1 FROM public.training_notice_signups WHERE training_notice_id=p_training_notice_id AND discord_user_id=v_discord_id);
END;
$$;
REVOKE ALL ON FUNCTION public.lcfms_training_web_status(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lcfms_training_web_status(uuid) TO authenticated;


-- Training session details and aggregate availability are safe to display before sign-in.
GRANT SELECT ON public.training_notices TO anon, authenticated;
DROP POLICY IF EXISTS "Public can view training notices for sign-up" ON public.training_notices;
CREATE POLICY "Public can view training notices for sign-up"
  ON public.training_notices FOR SELECT TO anon, authenticated
  USING (true);
GRANT EXECUTE ON FUNCTION public.lcfms_training_web_status(uuid) TO anon;
