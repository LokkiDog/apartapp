ALTER TABLE "cleaning_problems"
  ADD COLUMN "category" "task_category" DEFAULT 'general' NOT NULL,
  ADD COLUMN "expected_amount_eur" numeric(12, 2),
  ADD CONSTRAINT "problem_cash_amount" CHECK (
    ("category" = 'general' AND "expected_amount_eur" IS NULL)
    OR ("category" = 'cash' AND "expected_amount_eur" IS NOT NULL AND "expected_amount_eur" > 0)
  );
