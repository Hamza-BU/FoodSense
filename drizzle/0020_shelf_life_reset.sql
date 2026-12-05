ALTER TABLE "households" ADD COLUMN "shelf_life_reset_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "household_shelf_life" ADD COLUMN "reset_at" timestamp with time zone;