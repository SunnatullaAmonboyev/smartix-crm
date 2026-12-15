ALTER TABLE online_tests
  ADD COLUMN IF NOT EXISTS test_code INT;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM online_tests
    WHERE test_code IS NOT NULL
    GROUP BY test_code
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'online_tests has duplicate test_code values; resolve them before adding the unique index';
  END IF;
END;
$$;

CREATE UNIQUE INDEX IF NOT EXISTS online_tests_test_code_unique
  ON online_tests (test_code)
  WHERE test_code IS NOT NULL;
