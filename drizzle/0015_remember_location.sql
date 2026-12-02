ALTER TABLE "receipt_corrections" ADD COLUMN "location" "storage_location";--> statement-breakpoint
ALTER TABLE "receipt_lines" ADD COLUMN "suggested_location" "storage_location";