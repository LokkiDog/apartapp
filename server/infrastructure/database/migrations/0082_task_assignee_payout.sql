ALTER TABLE "tasks" ADD COLUMN "assignee_payout_eur" numeric(12, 2) DEFAULT 0 NOT NULL
  CONSTRAINT "task_assignee_payout_nonnegative" CHECK ("assignee_payout_eur" >= 0);
