ALTER TABLE public.test_submissions
  ADD COLUMN IF NOT EXISTS student_id UUID
  REFERENCES public.students(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS test_submissions_student_submitted_at_idx
  ON public.test_submissions (student_id, submitted_at DESC);
