CREATE TABLE "ai_recipes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"household_id" uuid NOT NULL,
	"created_by" uuid,
	"ingredient_hash" text NOT NULL,
	"recipe" jsonb NOT NULL,
	"model" text NOT NULL,
	"on_demand" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_recipes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ai_recipes" ADD CONSTRAINT "ai_recipes_household_id_households_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."households"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_recipes" ADD CONSTRAINT "ai_recipes_created_by_profiles_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_recipes_household_hash_created_idx" ON "ai_recipes" USING btree ("household_id","ingredient_hash","created_at");--> statement-breakpoint
CREATE INDEX "ai_recipes_household_created_idx" ON "ai_recipes" USING btree ("household_id","created_at");