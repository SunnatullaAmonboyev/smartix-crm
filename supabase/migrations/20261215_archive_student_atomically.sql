CREATE OR REPLACE FUNCTION archive_student(
  p_student_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE students
  SET status = 'paused'
  WHERE id = p_student_id;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  UPDATE enrollments
  SET status = 'left'
  WHERE student_id = p_student_id
    AND status = 'active';

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION archive_student(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION archive_student(UUID) TO service_role;
