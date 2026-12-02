CREATE TABLE "receipt_corrections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"household_id" uuid NOT NULL,
	"store_key" text DEFAULT '' NOT NULL,
	"raw_key" text NOT NULL,
	"name" text NOT NULL,
	"category_slug" text,
	"unit" text,
	"times_used" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "receipt_corrections_household_store_raw_unique" UNIQUE("household_id","store_key","raw_key"),
	CONSTRAINT "receipt_corrections_raw_key_check" CHECK ("receipt_corrections"."raw_key" <> ''),
	CONSTRAINT "receipt_corrections_unit_check" CHECK ("unit" is null or "unit" in ('item', 'g', 'kg', 'ml', 'l', 'oz', 'lb', 'pack', 'bunch'))
);
--> statement-breakpoint
ALTER TABLE "receipt_corrections" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "receipt_lines" ADD COLUMN "ai_name" text;--> statement-breakpoint
ALTER TABLE "receipt_lines" ADD COLUMN "ai_category_slug" text;--> statement-breakpoint
ALTER TABLE "receipt_lines" ADD COLUMN "ai_quantity" numeric(10, 3);--> statement-breakpoint
ALTER TABLE "receipt_lines" ADD COLUMN "ai_is_food" boolean;--> statement-breakpoint
ALTER TABLE "receipt_lines" ADD COLUMN "applied_correction" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "receipt_lines" ADD COLUMN "final_included" boolean;--> statement-breakpoint
ALTER TABLE "receipt_lines" ADD COLUMN "final_name" text;--> statement-breakpoint
ALTER TABLE "receipt_lines" ADD COLUMN "final_category_slug" text;--> statement-breakpoint
ALTER TABLE "receipt_lines" ADD COLUMN "final_quantity" numeric(10, 3);--> statement-breakpoint
ALTER TABLE "receipt_lines" ADD COLUMN "final_unit" text;--> statement-breakpoint
ALTER TABLE "receipt_lines" ADD COLUMN "final_location" "storage_location";--> statement-breakpoint
ALTER TABLE "receipt_lines" ADD COLUMN "final_price_cents" integer;--> statement-breakpoint
ALTER TABLE "receipts" ADD COLUMN "accuracy" numeric(4, 3);--> statement-breakpoint
ALTER TABLE "receipts" ADD COLUMN "confirmed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "receipts" ADD COLUMN "image_deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "receipt_corrections" ADD CONSTRAINT "receipt_corrections_household_id_households_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."households"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_corrections" ADD CONSTRAINT "receipt_corrections_category_slug_categories_slug_fk" FOREIGN KEY ("category_slug") REFERENCES "public"."categories"("slug") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_lines" ADD CONSTRAINT "receipt_lines_final_unit_check" CHECK ("final_unit" is null or "final_unit" in ('item', 'g', 'kg', 'ml', 'l', 'oz', 'lb', 'pack', 'bunch'));