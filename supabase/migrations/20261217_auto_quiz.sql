CREATE TABLE IF NOT EXISTS quiz_questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  question TEXT NOT NULL CHECK (char_length(question) BETWEEN 1 AND 300),
  image_file_id TEXT,
  options JSONB NOT NULL CHECK (
    jsonb_typeof(options) = 'array'
    AND jsonb_array_length(options) = 4
  ),
  correct_option_id INT NOT NULL CHECK (correct_option_id BETWEEN 0 AND 3),
  created_by BIGINT,
  is_sent BOOLEAN NOT NULL DEFAULT false,
  claimed_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS quiz_questions_unsent_created_idx
  ON quiz_questions (created_at, id)
  WHERE is_sent = false;

CREATE TABLE IF NOT EXISTS quiz_settings (
  id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
  is_enabled BOOLEAN NOT NULL DEFAULT true,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO quiz_settings (id, is_enabled)
VALUES (true, true)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS quiz_polls (
  poll_id TEXT PRIMARY KEY,
  question_id UUID NOT NULL REFERENCES quiz_questions(id) ON DELETE RESTRICT,
  group_chat_id BIGINT NOT NULL,
  message_id BIGINT NOT NULL,
  quiz_date DATE NOT NULL,
  correct_option_id INT NOT NULL CHECK (correct_option_id BETWEEN 0 AND 3),
  sent_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS quiz_daily_scores (
  score_date DATE NOT NULL,
  telegram_id BIGINT NOT NULL,
  answered_count INT NOT NULL DEFAULT 0 CHECK (answered_count >= 0),
  correct_count INT NOT NULL DEFAULT 0 CHECK (
    correct_count >= 0 AND correct_count <= answered_count
  ),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (score_date, telegram_id)
);

CREATE TABLE IF NOT EXISTS quiz_poll_answers (
  poll_id TEXT NOT NULL REFERENCES quiz_polls(poll_id) ON DELETE CASCADE,
  telegram_id BIGINT NOT NULL,
  score_date DATE NOT NULL,
  is_correct BOOLEAN NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (poll_id, telegram_id)
);

CREATE TABLE IF NOT EXISTS quiz_daily_reports (
  report_date DATE PRIMARY KEY,
  claimed_at TIMESTAMPTZ DEFAULT now(),
  sent_at TIMESTAMPTZ
);

ALTER TABLE quiz_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE quiz_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE quiz_polls ENABLE ROW LEVEL SECURITY;
ALTER TABLE quiz_daily_scores ENABLE ROW LEVEL SECURITY;
ALTER TABLE quiz_poll_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE quiz_daily_reports ENABLE ROW LEVEL SECURITY;

GRANT ALL PRIVILEGES ON TABLE
  quiz_questions, quiz_settings, quiz_polls, quiz_daily_scores,
  quiz_poll_answers, quiz_daily_reports
TO service_role;

CREATE OR REPLACE FUNCTION claim_next_quiz_question()
RETURNS SETOF quiz_questions
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  WITH next_question AS (
    SELECT id
    FROM quiz_questions
    WHERE is_sent = false
      AND (claimed_at IS NULL OR claimed_at < now() - interval '15 minutes')
    ORDER BY created_at, id
    FOR UPDATE SKIP LOCKED
    LIMIT 1
  )
  UPDATE quiz_questions AS question
  SET claimed_at = now()
  FROM next_question
  WHERE question.id = next_question.id
  RETURNING question.*;
$$;

CREATE OR REPLACE FUNCTION complete_quiz_question(
  p_question_id UUID,
  p_poll_id TEXT,
  p_group_chat_id BIGINT,
  p_message_id BIGINT,
  p_quiz_date DATE
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_correct_option INT;
BEGIN
  SELECT correct_option_id
  INTO v_correct_option
  FROM quiz_questions
  WHERE id = p_question_id
    AND is_sent = false
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'QUIZ_QUESTION_NOT_CLAIMED';
  END IF;

  INSERT INTO quiz_polls (
    poll_id, question_id, group_chat_id, message_id, quiz_date, correct_option_id
  )
  VALUES (
    p_poll_id, p_question_id, p_group_chat_id, p_message_id, p_quiz_date, v_correct_option
  );

  UPDATE quiz_questions
  SET is_sent = true, sent_at = now(), claimed_at = NULL
  WHERE id = p_question_id;
END;
$$;

CREATE OR REPLACE FUNCTION record_quiz_answer(
  p_poll_id TEXT,
  p_telegram_id BIGINT,
  p_option_id INT,
  p_full_name TEXT,
  p_username TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_score_date DATE;
  v_previous_date DATE;
  v_correct_option INT;
  v_previous_correct BOOLEAN;
  v_has_previous BOOLEAN;
  v_is_correct BOOLEAN;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_poll_id || ':' || p_telegram_id::TEXT, 0));

  SELECT correct_option_id
  INTO v_correct_option
  FROM quiz_polls
  WHERE poll_id = p_poll_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'QUIZ_POLL_NOT_FOUND';
  END IF;

  v_score_date := (now() AT TIME ZONE 'Asia/Tashkent')::DATE;

  INSERT INTO bot_users (telegram_id, full_name, username, is_guest)
  VALUES (p_telegram_id, COALESCE(NULLIF(p_full_name, ''), 'Foydalanuvchi'), p_username, true)
  ON CONFLICT (telegram_id) DO UPDATE
  SET full_name = EXCLUDED.full_name,
      username = COALESCE(EXCLUDED.username, bot_users.username);

  SELECT is_correct, score_date
  INTO v_previous_correct, v_previous_date
  FROM quiz_poll_answers
  WHERE poll_id = p_poll_id AND telegram_id = p_telegram_id
  FOR UPDATE;
  v_has_previous := FOUND;

  IF p_option_id IS NULL THEN
    IF v_has_previous THEN
      DELETE FROM quiz_poll_answers
      WHERE poll_id = p_poll_id AND telegram_id = p_telegram_id;

      UPDATE quiz_daily_scores
      SET answered_count = GREATEST(answered_count - 1, 0),
          correct_count = GREATEST(correct_count - v_previous_correct::INT, 0),
          updated_at = now()
      WHERE score_date = v_previous_date AND telegram_id = p_telegram_id;
    END IF;
    RETURN;
  END IF;

  IF p_option_id < 0 OR p_option_id > 3 THEN
    RAISE EXCEPTION 'QUIZ_OPTION_OUT_OF_RANGE';
  END IF;

  v_is_correct := p_option_id = v_correct_option;

  IF v_has_previous THEN
    UPDATE quiz_poll_answers
    SET is_correct = v_is_correct, score_date = v_score_date, updated_at = now()
    WHERE poll_id = p_poll_id AND telegram_id = p_telegram_id;

    IF v_previous_date = v_score_date THEN
      UPDATE quiz_daily_scores
      SET correct_count = correct_count + v_is_correct::INT - v_previous_correct::INT,
          updated_at = now()
      WHERE score_date = v_score_date AND telegram_id = p_telegram_id;
    ELSE
      UPDATE quiz_daily_scores
      SET answered_count = GREATEST(answered_count - 1, 0),
          correct_count = GREATEST(correct_count - v_previous_correct::INT, 0),
          updated_at = now()
      WHERE score_date = v_previous_date AND telegram_id = p_telegram_id;

      INSERT INTO quiz_daily_scores (score_date, telegram_id, answered_count, correct_count)
      VALUES (v_score_date, p_telegram_id, 1, v_is_correct::INT)
      ON CONFLICT (score_date, telegram_id) DO UPDATE
      SET answered_count = quiz_daily_scores.answered_count + 1,
          correct_count = quiz_daily_scores.correct_count + EXCLUDED.correct_count,
          updated_at = now();
    END IF;
  ELSE
    INSERT INTO quiz_poll_answers (poll_id, telegram_id, score_date, is_correct)
    VALUES (p_poll_id, p_telegram_id, v_score_date, v_is_correct);

    INSERT INTO quiz_daily_scores (score_date, telegram_id, answered_count, correct_count)
    VALUES (v_score_date, p_telegram_id, 1, v_is_correct::INT)
    ON CONFLICT (score_date, telegram_id) DO UPDATE
    SET answered_count = quiz_daily_scores.answered_count + 1,
        correct_count = quiz_daily_scores.correct_count + EXCLUDED.correct_count,
        updated_at = now();
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION claim_quiz_daily_report(p_report_date DATE)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_claimed DATE;
BEGIN
  INSERT INTO quiz_daily_reports (report_date, claimed_at)
  VALUES (p_report_date, now())
  ON CONFLICT (report_date) DO UPDATE
  SET claimed_at = now()
  WHERE quiz_daily_reports.sent_at IS NULL
    AND (
      quiz_daily_reports.claimed_at IS NULL
      OR quiz_daily_reports.claimed_at < now() - interval '10 minutes'
    )
  RETURNING report_date INTO v_claimed;

  RETURN v_claimed IS NOT NULL;
END;
$$;

REVOKE ALL ON FUNCTION claim_next_quiz_question() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION complete_quiz_question(UUID, TEXT, BIGINT, BIGINT, DATE) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION record_quiz_answer(TEXT, BIGINT, INT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION claim_quiz_daily_report(DATE) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION claim_next_quiz_question() TO service_role;
GRANT EXECUTE ON FUNCTION complete_quiz_question(UUID, TEXT, BIGINT, BIGINT, DATE) TO service_role;
GRANT EXECUTE ON FUNCTION record_quiz_answer(TEXT, BIGINT, INT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION claim_quiz_daily_report(DATE) TO service_role;
