ALTER TABLE transactions
  ADD COLUMN IF NOT EXISTS payment_id UUID REFERENCES payments(id) ON DELETE SET NULL;

CREATE OR REPLACE FUNCTION confirm_payment_submission(
  p_payment_id UUID,
  p_admin_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_payment payments%ROWTYPE;
  v_student_name TEXT;
  v_group_name TEXT;
BEGIN
  SELECT * INTO v_payment
  FROM payments
  WHERE id = p_payment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PAYMENT_NOT_FOUND';
  END IF;

  IF v_payment.status = 'confirmed' THEN
    RETURN jsonb_build_object('already_confirmed', true, 'payment', to_jsonb(v_payment));
  END IF;

  IF v_payment.status <> 'pending' THEN
    RAISE EXCEPTION 'PAYMENT_NOT_PENDING';
  END IF;

  UPDATE payments
  SET status = 'confirmed',
      confirmed_by = p_admin_id,
      confirmed_at = now()
  WHERE id = v_payment.id
  RETURNING * INTO v_payment;

  UPDATE enrollments
  SET current_cycle = GREATEST(COALESCE(current_cycle, 1), v_payment.cycle_number + 1),
      lessons_attended_in_cycle = CASE
        WHEN COALESCE(current_cycle, 1) <= v_payment.cycle_number THEN 0
        ELSE lessons_attended_in_cycle
      END
  WHERE student_id = v_payment.student_id
    AND group_id = v_payment.group_id;

  SELECT full_name INTO v_student_name FROM students WHERE id = v_payment.student_id;
  SELECT name INTO v_group_name FROM groups WHERE id = v_payment.group_id;

  IF NOT EXISTS (SELECT 1 FROM transactions WHERE payment_id = v_payment.id) THEN
    INSERT INTO transactions (
      type, scope, category, amount, payment_method, description,
      transaction_date, created_by, payment_id
    )
    VALUES (
      'income', 'center', 'O‘quvchi to‘lovi', v_payment.amount,
      CASE WHEN v_payment.payment_method = 'cash' THEN 'cash' ELSE 'card' END,
      COALESCE(v_student_name, '') || ' — ' || COALESCE(v_group_name, '') ||
        ' (' || v_payment.cycle_number || '-sikl)',
      (v_payment.paid_at AT TIME ZONE 'Asia/Tashkent')::date,
      p_admin_id, v_payment.id
    );
  END IF;

  RETURN jsonb_build_object(
    'already_confirmed', false,
    'payment', to_jsonb(v_payment),
    'student_name', v_student_name,
    'group_name', v_group_name
  );
END;
$$;

REVOKE ALL ON FUNCTION confirm_quick_payment(UUID, UUID, NUMERIC, DATE, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION confirm_payment_submission(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION confirm_quick_payment(UUID, UUID, NUMERIC, DATE, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION confirm_payment_submission(UUID, UUID) TO service_role;
