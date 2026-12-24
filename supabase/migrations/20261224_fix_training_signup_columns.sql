-- Fix Training Notice Discord publishing and signup display.
-- The bot and website both read these fields from training_notice_signups.
ALTER TABLE public.training_notice_signups
  ADD COLUMN IF NOT EXISTS attendee_name text,
  ADD COLUMN IF NOT EXISTS collar_number text;

COMMENT ON COLUMN public.training_notice_signups.attendee_name IS
  'Name supplied by the member when signing up for a training notice.';
COMMENT ON COLUMN public.training_notice_signups.collar_number IS
  'Collar number supplied by the member when signing up for a training notice.';
