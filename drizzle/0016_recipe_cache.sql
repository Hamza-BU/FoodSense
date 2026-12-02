CREATE TABLE "recipe_cache" (
	"key" text PRIMARY KEY NOT NULL,
	"ingredients" text[] NOT NULL,
	"results" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "recipe_cache" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "recipe_details_cache" (
	"recipe_id" integer PRIMARY KEY NOT NULL,
	"details" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "recipe_details_cache" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "recipe_refreshes" (
	"household_id" uuid PRIMARY KEY NOT NULL,
	"refreshed_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "recipe_refreshes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "recipe_refreshes" ADD CONSTRAINT "recipe_refreshes_household_id_households_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."households"("id") ON DELETE cascade ON UPDATE no action;