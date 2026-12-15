ALTER TABLE public.enrollments
  ADD COLUMN IF NOT EXISTS payment_reminder_cycle INT;

COMMENT ON COLUMN public.enrollments.payment_reminder_cycle IS
  'Last enrollment cycle for which a Telegram payment reminder was claimed.';
