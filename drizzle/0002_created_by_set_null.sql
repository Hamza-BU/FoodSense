ALTER TABLE "households" DROP CONSTRAINT "households_created_by_profiles_id_fk";
--> statement-breakpoint
ALTER TABLE "households" ADD CONSTRAINT "households_created_by_profiles_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("id") ON DELETE set null ON UPDATE no action;