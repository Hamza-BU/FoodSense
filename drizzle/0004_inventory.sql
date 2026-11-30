CREATE TYPE "public"."expiry_source" AS ENUM('predicted', 'printed', 'manual');--> statement-breakpoint
CREATE TYPE "public"."item_event_type" AS ENUM('added', 'used', 'partly_used', 'wasted', 'moved', 'edited');--> statement-breakpoint
CREATE TYPE "public"."item_status" AS ENUM('active', 'used', 'wasted');--> statement-breakpoint
CREATE TYPE "public"."storage_location" AS ENUM('fridge', 'freezer', 'pantry');--> statement-breakpoint
CREATE TABLE "categories" (
	"slug" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"default_location" "storage_location" NOT NULL,
	"avg_price_cents" integer NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "categories" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "inventory_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"household_id" uuid NOT NULL,
	"name" text NOT NULL,
	"category_slug" text NOT NULL,
	"quantity" numeric(10, 3) NOT NULL,
	"unit" text NOT NULL,
	"location" "storage_location" NOT NULL,
	"purchase_date" date NOT NULL,
	"expiry_date" date NOT NULL,
	"expiry_source" "expiry_source" NOT NULL,
	"owner_id" uuid,
	"status" "item_status" DEFAULT 'active' NOT NULL,
	"price_cents" integer,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_items_unit_check" CHECK ("unit" in ('item', 'g', 'kg', 'ml', 'l', 'oz', 'lb', 'pack', 'bunch'))
);
--> statement-breakpoint
ALTER TABLE "inventory_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "item_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"household_id" uuid NOT NULL,
	"item_id" uuid,
	"user_id" uuid,
	"type" "item_event_type" NOT NULL,
	"item_name" text NOT NULL,
	"category_slug" text NOT NULL,
	"quantity" numeric(10, 3) NOT NULL,
	"unit" text NOT NULL,
	"location" "storage_location" NOT NULL,
	"price_cents" integer,
	"from_location" "storage_location",
	"to_location" "storage_location",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "item_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "shelf_life_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"category_slug" text NOT NULL,
	"location" "storage_location" NOT NULL,
	"days" integer NOT NULL,
	"source" text NOT NULL,
	"notes" text,
	CONSTRAINT "shelf_life_rules_category_location_unique" UNIQUE("category_slug","location"),
	CONSTRAINT "shelf_life_rules_days_check" CHECK ("shelf_life_rules"."days" >= 0)
);
--> statement-breakpoint
ALTER TABLE "shelf_life_rules" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_household_id_households_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."households"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_category_slug_categories_slug_fk" FOREIGN KEY ("category_slug") REFERENCES "public"."categories"("slug") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_owner_id_profiles_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_created_by_profiles_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_events" ADD CONSTRAINT "item_events_household_id_households_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."households"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_events" ADD CONSTRAINT "item_events_item_id_inventory_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."inventory_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_events" ADD CONSTRAINT "item_events_user_id_profiles_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shelf_life_rules" ADD CONSTRAINT "shelf_life_rules_category_slug_categories_slug_fk" FOREIGN KEY ("category_slug") REFERENCES "public"."categories"("slug") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inventory_items_household_status_expiry_idx" ON "inventory_items" USING btree ("household_id","status","expiry_date");--> statement-breakpoint
CREATE INDEX "item_events_household_type_created_idx" ON "item_events" USING btree ("household_id","type","created_at");--> statement-breakpoint
CREATE INDEX "item_events_item_id_idx" ON "item_events" USING btree ("item_id");