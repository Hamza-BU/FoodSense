CREATE TABLE "household_shelf_life" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"household_id" uuid NOT NULL,
	"category_slug" text NOT NULL,
	"location" "storage_location" NOT NULL,
	"days" integer NOT NULL,
	"base_days" integer NOT NULL,
	"sample_count" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "household_shelf_life_household_category_location_unique" UNIQUE("household_id","category_slug","location"),
	CONSTRAINT "household_shelf_life_days_check" CHECK ("household_shelf_life"."days" >= 0 and "household_shelf_life"."base_days" >= 0)
);
--> statement-breakpoint
ALTER TABLE "household_shelf_life" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "households" ADD COLUMN "learn_shelf_life" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "inventory_items" ADD COLUMN "predicted_days" integer;--> statement-breakpoint
ALTER TABLE "item_events" ADD COLUMN "purchase_date" date;--> statement-breakpoint
ALTER TABLE "item_events" ADD COLUMN "expiry_date" date;--> statement-breakpoint
ALTER TABLE "item_events" ADD COLUMN "expiry_source" "expiry_source";--> statement-breakpoint
ALTER TABLE "item_events" ADD COLUMN "predicted_days" integer;--> statement-breakpoint
ALTER TABLE "household_shelf_life" ADD CONSTRAINT "household_shelf_life_household_id_households_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."households"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "household_shelf_life" ADD CONSTRAINT "household_shelf_life_category_slug_categories_slug_fk" FOREIGN KEY ("category_slug") REFERENCES "public"."categories"("slug") ON DELETE cascade ON UPDATE no action;