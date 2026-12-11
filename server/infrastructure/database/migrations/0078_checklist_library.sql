CREATE TABLE "checklist_templates" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organization_id" uuid NOT NULL REFERENCES "organizations" ("id"),
  "name" text NOT NULL,
  "entries" jsonb NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX "checklist_templates_organization_idx" ON "checklist_templates" ("organization_id");
--> statement-breakpoint
ALTER TABLE "apartment_types" ADD COLUMN "checklist_configuration" jsonb;
--> statement-breakpoint
ALTER TABLE "apartments" ADD COLUMN "checklist_configuration" jsonb;
--> statement-breakpoint
ALTER TABLE "cleanings" ADD COLUMN "checklist_customized" boolean;
--> statement-breakpoint
WITH imported AS (
  INSERT INTO "checklist_templates" ("id", "organization_id", "name", "entries")
  SELECT "id", "organization_id", "name", "default_checklist"
  FROM "apartment_types"
  WHERE jsonb_array_length("default_checklist") > 0
  RETURNING "id", "organization_id"
)
UPDATE "apartment_types" AS apartment_type
SET "checklist_configuration" = jsonb_build_object('entries', '[]'::jsonb, 'templateIds', jsonb_build_array(imported."id"))
FROM imported
WHERE apartment_type."id" = imported."id"
  AND apartment_type."organization_id" = imported."organization_id";
