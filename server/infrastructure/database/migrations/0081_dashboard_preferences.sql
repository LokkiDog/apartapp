CREATE TABLE "dashboard_preferences" (
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "view" text NOT NULL CHECK ("view" IN ('cleanings', 'bookings')),
  PRIMARY KEY ("organization_id", "user_id")
);
