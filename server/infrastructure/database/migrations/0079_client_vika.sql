ALTER TABLE "organizations" ADD COLUMN "vika_enabled" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
ALTER TABLE "organizations" ALTER COLUMN "vika_enabled" SET DEFAULT false;
