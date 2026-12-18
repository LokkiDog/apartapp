ALTER TABLE "tasks" ADD COLUMN "expenses" jsonb;
--> statement-breakpoint
ALTER TABLE "financial_entries" ADD COLUMN "task_id" uuid REFERENCES "tasks"("id") ON DELETE CASCADE;
--> statement-breakpoint
CREATE INDEX "financial_entries_task_idx" ON "financial_entries" ("task_id");
