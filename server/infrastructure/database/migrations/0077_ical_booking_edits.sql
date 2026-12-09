ALTER TABLE "stays"
  ADD COLUMN "ical_remote_check_in_on" date,
  ADD COLUMN "ical_remote_check_out_on" date,
  ADD COLUMN "ical_locally_edited" boolean DEFAULT false NOT NULL,
  ADD COLUMN "ical_date_conflict" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
UPDATE "stays"
SET "ical_remote_check_in_on" = "check_in_on", "ical_remote_check_out_on" = "check_out_on"
WHERE "source" = 'ical';
--> statement-breakpoint
CREATE INDEX "stay_ical_date_conflict_idx" ON "stays" ("organization_id") WHERE "ical_date_conflict";
--> statement-breakpoint
CREATE TABLE "ical_ignored_events" (
  "organization_id" uuid NOT NULL REFERENCES "organizations" ("id"),
  "feed_id" uuid NOT NULL REFERENCES "ical_feeds" ("id") ON DELETE CASCADE,
  "uid" text NOT NULL,
  PRIMARY KEY ("feed_id", "uid")
);
