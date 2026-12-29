-- Store structured LCFMS career application questions (text and checkbox types).
-- Existing text[] questions are converted to JSONB without losing their text.
DO $$
DECLARE
  question_data_type text;
BEGIN
  SELECT data_type INTO question_data_type
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'recruitment_opportunities'
    AND column_name = 'questions';

  IF question_data_type = 'ARRAY' THEN
    ALTER TABLE public.recruitment_opportunities
      ALTER COLUMN questions TYPE jsonb
      USING to_jsonb(questions);
  ELSIF question_data_type = 'json' THEN
    ALTER TABLE public.recruitment_opportunities
      ALTER COLUMN questions TYPE jsonb
      USING questions::jsonb;
  END IF;
END $$;
