ALTER TABLE quiz_questions
  DROP CONSTRAINT IF EXISTS quiz_questions_question_check,
  DROP CONSTRAINT IF EXISTS quiz_questions_question_length_check;

ALTER TABLE quiz_questions
  ADD CONSTRAINT quiz_questions_question_length_check
  CHECK (char_length(question) BETWEEN 1 AND 1000);
