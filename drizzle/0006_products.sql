CREATE TYPE "public"."product_lookup_status" AS ENUM('found', 'not_found');--> statement-breakpoint
CREATE TYPE "public"."product_source" AS ENUM('open_food_facts', 'user');--> statement-breakpoint
CREATE TABLE "products" (
	"barcode" text PRIMARY KEY NOT NULL,
	"name" text,
	"brand" text,
	"package_quantity" text,
	"image_url" text,
	"category_slug" text,
	"off_categories" text[],
	"source" "product_source" NOT NULL,
	"lookup_status" "product_lookup_status" NOT NULL,
	"created_by" uuid,
	"last_checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "products_barcode_digits_check" CHECK ("products"."barcode" ~ '^[0-9]{8,14}$'),
	CONSTRAINT "products_found_has_name_check" CHECK ("products"."lookup_status" = 'not_found' OR "products"."name" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "products" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "inventory_items" ADD COLUMN "product_barcode" text;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_category_slug_categories_slug_fk" FOREIGN KEY ("category_slug") REFERENCES "public"."categories"("slug") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_created_by_profiles_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_product_barcode_products_barcode_fk" FOREIGN KEY ("product_barcode") REFERENCES "public"."products"("barcode") ON DELETE set null ON UPDATE no action;