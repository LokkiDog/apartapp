CREATE TABLE "payout_entries" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id"),
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "created_by_id" uuid NOT NULL REFERENCES "users"("id"),
  "occurred_on" date NOT NULL,
  "description" text NOT NULL,
  "amount_eur" numeric(12, 2) NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "payout_amount_nonzero" CHECK ("amount_eur" <> 0)
);
--> statement-breakpoint
CREATE INDEX "payout_user_date_idx" ON "payout_entries" ("organization_id", "user_id", "occurred_on");
