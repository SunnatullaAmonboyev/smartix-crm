-- SMARTIX TEACHER CRM — PostgreSQL / Supabase Sxemasi

-- 1. Foydalanuvchilar va 1-qurilma sessiya nazorati
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  telegram_id BIGINT UNIQUE NOT NULL,
  full_name TEXT NOT NULL,
  phone TEXT,
  role TEXT NOT NULL DEFAULT 'parent' CHECK (role IN ('admin', 'teacher', 'parent', 'student')),
  active_session_token TEXT,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. O'quvchilar (CRM) — Noyob 4 xonali ID bilan
CREATE TABLE IF NOT EXISTS students (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_code VARCHAR(4) UNIQUE NOT NULL,
  full_name TEXT NOT NULL,
  phone TEXT,
  school TEXT,
  grade TEXT,
  birth_date DATE,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'graduated')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE students
  ADD COLUMN IF NOT EXISTS birth_date DATE,
  ADD COLUMN IF NOT EXISTS notes TEXT;

-- 3. O'quvchining oila a'zolari (Ota, Ona, Aka — bir nechta raqam)
CREATE TABLE IF NOT EXISTS student_contacts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  phone TEXT NOT NULL,
  relation TEXT NOT NULL DEFAULT 'parent' CHECK (relation IN ('father', 'mother', 'brother', 'other')),
  telegram_chat_id BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (student_id, phone)
);

-- 4. Fanlar va yo'nalishlar (LMS)
CREATE TABLE IF NOT EXISTS subjects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT UNIQUE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 5. Guruhlar (har 13 ta dars = 1 to'lov davri)
CREATE TABLE IF NOT EXISTS groups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE RESTRICT,
  teacher_id UUID REFERENCES users(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  monthly_fee NUMERIC(12, 2) NOT NULL DEFAULT 0,
  lessons_per_cycle INT NOT NULL DEFAULT 13,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 6. O'quvchini guruhga biriktirish va 13 darslik sikl hisoblagichi
CREATE TABLE IF NOT EXISTS enrollments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  group_id UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  current_cycle INT NOT NULL DEFAULT 1,
  lessons_attended_in_cycle INT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'left')),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (student_id, group_id)
);

-- 7. O'tilgan darslar
CREATE TABLE IF NOT EXISTS lessons (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  lesson_date DATE NOT NULL DEFAULT CURRENT_DATE,
  topic TEXT,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (group_id, lesson_date)
);

-- 8. Davomat (Keldi / Kelmadi / Sababli — takroriy yozuvsiz)
CREATE TABLE IF NOT EXISTS attendance (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lesson_id UUID NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('keldi', 'kelmadi', 'sababli')),
  note TEXT,
  marked_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (lesson_id, student_id)
);

-- 9. O'quvchi to'lovlari (Admin tasdiqlamaguncha to'langan hisoblanmaydi)
CREATE TABLE IF NOT EXISTS payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  group_id UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  cycle_number INT NOT NULL,
  amount NUMERIC(12, 2) NOT NULL,
  payment_method TEXT NOT NULL DEFAULT 'cash' CHECK (payment_method IN ('cash', 'card', 'transfer')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'rejected')),
  receipt_note TEXT,
  paid_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  confirmed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  confirmed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (student_id, group_id, cycle_number)
);

-- 10. Umumiy daromad va xarajatlar (Markaz va shaxsiy)
CREATE TABLE IF NOT EXISTS transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  type TEXT NOT NULL CHECK (type IN ('income', 'expense')),
  scope TEXT NOT NULL DEFAULT 'center' CHECK (scope IN ('center', 'personal')),
  category TEXT NOT NULL,
  amount NUMERIC(12, 2) NOT NULL,
  payment_method TEXT NOT NULL DEFAULT 'cash' CHECK (payment_method IN ('cash', 'card')),
  description TEXT,
  transaction_date DATE NOT NULL DEFAULT CURRENT_DATE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 11. LMS materiallari (Video, nazariya, mashq, test)
CREATE TABLE IF NOT EXISTS lms_materials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  material_type TEXT NOT NULL CHECK (material_type IN ('video', 'theory', 'exercise', 'test')),
  content_url TEXT,
  description TEXT,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 12. O'quvchi test va mashq natijalari
CREATE TABLE IF NOT EXISTS test_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  material_id UUID NOT NULL REFERENCES lms_materials(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  score NUMERIC(5, 2) NOT NULL,
  max_score NUMERIC(5, 2) NOT NULL DEFAULT 100,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 13. Audit log (Xavfsizlik va barcha muhim amallar tarixi)
CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT,
  details JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Xavfsizlik: Barcha jadvallarda RLS ni yoqish
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE students ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE enrollments ENABLE ROW LEVEL SECURITY;
ALTER TABLE lessons ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendance ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE lms_materials ENABLE ROW LEVEL SECURITY;
ALTER TABLE test_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;

-- Boshlang'ich fanlarni kiritish
INSERT INTO subjects (name) VALUES
  ('Matematika'),
  ('Ingliz tili'),
  ('Prezident maktabiga tayyorlov'),
  ('Kimyo'),
  ('Biologiya')
ON CONFLICT (name) DO NOTHING;
GRANT USAGE ON SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO service_role;
-- 1. Test jadvallarini schema.sql bilan sinxronlash
CREATE TABLE IF NOT EXISTS bot_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  telegram_id BIGINT UNIQUE NOT NULL,
  full_name TEXT NOT NULL,
  username TEXT,
  referred_by BIGINT,
  referral_count INT NOT NULL DEFAULT 0,
  bonus_points INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS online_tests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  answer_key TEXT NOT NULL,
  question_count INT NOT NULL,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'finished')),
  results_published BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS test_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  test_id UUID NOT NULL REFERENCES online_tests(id) ON DELETE CASCADE,
  telegram_id BIGINT NOT NULL,
  student_name TEXT NOT NULL,
  answers TEXT NOT NULL,
  correct_count INT NOT NULL DEFAULT 0,
  score NUMERIC(6, 2) NOT NULL DEFAULT 0,
  duration_seconds INT NOT NULL DEFAULT 0,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (test_id, telegram_id)
);

ALTER TABLE bot_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE online_tests ENABLE ROW LEVEL SECURITY;
ALTER TABLE test_submissions ENABLE ROW LEVEL SECURITY;

-- 2. Transactions jadvalini payments ga bog'lash
ALTER TABLE transactions
  ADD COLUMN IF NOT EXISTS payment_id UUID REFERENCES payments(id) ON DELETE SET NULL;

-- 3. Atomik to'lov saqlash funksiyasi (PostgreSQL Transaction)
CREATE OR REPLACE FUNCTION confirm_quick_payment(
  p_student_id UUID,
  p_group_id UUID,
  p_amount NUMERIC,
  p_paid_date DATE,
  p_admin_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_month_start TIMESTAMPTZ;
  v_month_end TIMESTAMPTZ;
  v_paid_at TIMESTAMPTZ;
  v_existing_id UUID;
  v_cycle INT;
  v_payment_id UUID;
  v_stu_name TEXT;
  v_grp_name TEXT;
BEGIN
  v_month_start := date_trunc('month', p_paid_date)::timestamptz;
  v_month_end := (date_trunc('month', p_paid_date) + interval '1 month' - interval '1 millisecond')::timestamptz;
  v_paid_at := (p_paid_date::text || ' 12:00:00+05')::timestamptz;

  SELECT id INTO v_existing_id
  FROM payments
  WHERE student_id = p_student_id
    AND group_id = p_group_id
    AND status = 'confirmed'
    AND paid_at >= v_month_start
    AND paid_at <= v_month_end
  LIMIT 1;

  IF v_existing_id IS NOT NULL THEN
    UPDATE payments
    SET amount = p_amount, paid_at = v_paid_at
    WHERE id = v_existing_id;

    UPDATE transactions
    SET amount = p_amount, transaction_date = p_paid_date
    WHERE payment_id = v_existing_id;

    RETURN jsonb_build_object('payment_id', v_existing_id, 'updated', true);
  END IF;

  SELECT COALESCE(current_cycle, 1) INTO v_cycle
  FROM enrollments
  WHERE student_id = p_student_id AND group_id = p_group_id
  LIMIT 1;

  IF v_cycle IS NULL THEN
    v_cycle := 1;
  END IF;

  INSERT INTO payments (
    student_id, group_id, cycle_number, amount, payment_method, status, paid_at, confirmed_by, confirmed_at
  )
  VALUES (
    p_student_id, p_group_id, v_cycle, p_amount, 'cash', 'confirmed', v_paid_at, p_admin_id, now()
  )
  ON CONFLICT (student_id, group_id, cycle_number)
  DO UPDATE SET
    amount = EXCLUDED.amount,
    paid_at = EXCLUDED.paid_at,
    status = 'confirmed',
    confirmed_by = p_admin_id,
    confirmed_at = now()
  RETURNING id INTO v_payment_id;

  UPDATE enrollments
  SET current_cycle = v_cycle + 1, lessons_attended_in_cycle = 0
  WHERE student_id = p_student_id AND group_id = p_group_id;

  SELECT full_name INTO v_stu_name FROM students WHERE id = p_student_id;
  SELECT name INTO v_grp_name FROM groups WHERE id = p_group_id;

  INSERT INTO transactions (
    type, scope, category, amount, payment_method, description, transaction_date, created_by, payment_id
  )
  VALUES (
    'income', 'center', 'O‘quvchi to‘lovi', p_amount, 'cash',
    COALESCE(v_stu_name, '') || ' — ' || COALESCE(v_grp_name, ''),
    p_paid_date, p_admin_id, v_payment_id
  );

  RETURN jsonb_build_object('payment_id', v_payment_id, 'updated', false);
END;
$$;

GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT EXECUTE ON FUNCTION confirm_quick_payment(UUID, UUID, NUMERIC, DATE, UUID) TO service_role;