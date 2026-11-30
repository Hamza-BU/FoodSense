CREATE TYPE "public"."plu_source" AS ENUM('seed', 'user');--> statement-breakpoint
CREATE TABLE "plu_codes" (
	"code" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"category_slug" text,
	"default_location" "storage_location",
	"source" "plu_source" NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plu_codes_code_check" CHECK ("plu_codes"."code" ~ '^[34][0-9]{3}$')
);
--> statement-breakpoint
ALTER TABLE "plu_codes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "plu_codes" ADD CONSTRAINT "plu_codes_category_slug_categories_slug_fk" FOREIGN KEY ("category_slug") REFERENCES "public"."categories"("slug") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plu_codes" ADD CONSTRAINT "plu_codes_created_by_profiles_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("id") ON DELETE set null ON UPDATE no action;