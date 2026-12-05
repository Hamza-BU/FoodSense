CREATE TYPE "public"."fridge_decision" AS ENUM('added', 'used', 'wasted', 'skipped');--> statement-breakpoint
CREATE TYPE "public"."fridge_scan_status" AS ENUM('uploading', 'uploaded', 'processing', 'ready', 'failed', 'confirmed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."fridge_suggestion" AS ENUM('add', 'keep', 'remove');--> statement-breakpoint
CREATE TABLE "fridge_scan_detections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"scan_id" uuid NOT NULL,
	"name" text NOT NULL,
	"category_slug" text,
	"estimated_quantity" numeric(10, 3),
	"unit" text,
	"confidence" real,
	"matched_item_id" uuid,
	"suggestion" "fridge_suggestion" NOT NULL,
	"decision" "fridge_decision",
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "fridge_scan_detections_unit_check" CHECK ("unit" is null or "unit" in ('item', 'g', 'kg', 'ml', 'l', 'oz', 'lb', 'pack', 'bunch')),
	CONSTRAINT "fridge_scan_detections_confidence_check" CHECK ("fridge_scan_detections"."confidence" is null or ("fridge_scan_detections"."confidence" >= 0 and "fridge_scan_detections"."confidence" <= 1))
);
--> statement-breakpoint
ALTER TABLE "fridge_scan_detections" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "fridge_scans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"household_id" uuid NOT NULL,
	"uploaded_by" uuid,
	"storage_path" text NOT NULL,
	"location" "storage_location" NOT NULL,
	"status" "fridge_scan_status" DEFAULT 'uploading' NOT NULL,
	"error" text,
	"model" text,
	"parse_ms" integer,
	"confirmed_at" timestamp with time zone,
	"image_deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fridge_scans_storage_path_unique" UNIQUE("storage_path")
);
--> statement-breakpoint
ALTER TABLE "fridge_scans" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "fridge_scan_detections" ADD CONSTRAINT "fridge_scan_detections_scan_id_fridge_scans_id_fk" FOREIGN KEY ("scan_id") REFERENCES "public"."fridge_scans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fridge_scan_detections" ADD CONSTRAINT "fridge_scan_detections_category_slug_categories_slug_fk" FOREIGN KEY ("category_slug") REFERENCES "public"."categories"("slug") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fridge_scan_detections" ADD CONSTRAINT "fridge_scan_detections_matched_item_id_inventory_items_id_fk" FOREIGN KEY ("matched_item_id") REFERENCES "public"."inventory_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fridge_scans" ADD CONSTRAINT "fridge_scans_household_id_households_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."households"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fridge_scans" ADD CONSTRAINT "fridge_scans_uploaded_by_profiles_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fridge_scan_detections_scan_id_idx" ON "fridge_scan_detections" USING btree ("scan_id");--> statement-breakpoint
CREATE INDEX "fridge_scan_detections_matched_item_id_idx" ON "fridge_scan_detections" USING btree ("matched_item_id");--> statement-breakpoint
CREATE INDEX "fridge_scans_household_created_idx" ON "fridge_scans" USING btree ("household_id","created_at");