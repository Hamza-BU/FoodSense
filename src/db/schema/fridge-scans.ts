import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  real,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

import { ITEM_UNITS } from "../constants";
import { households } from "./households";
import { categories, inventoryItems, storageLocation } from "./inventory";
import { profiles } from "./profiles";

// Fridge scans: a photo of a fridge shelf / freezer drawer / pantry shelf
// goes to the private "fridge-scans" Storage bucket at
// `{household_id}/{scan_id}.jpg`, a background job asks the AI what food it
// sees, matches that against the household's active items in that location,
// and stores the suggestions here for the user to review. RLS is on with no
// policies: only server code reads and writes these tables. Bucket + upload
// policy: drizzle/0022_fridge_scans_storage.sql. The photo is deleted after
// confirm or cancel, and by the hourly cleanup after 24 hours.

// uploading: row created, photo not uploaded yet (the only state in which
//   the upload policy lets the uploader write the photo).
// uploaded → processing → ready | failed. confirmed: reviewed and applied.
// cancelled: the user discarded it (photo deleted, nothing applied).
export const fridgeScanStatus = pgEnum("fridge_scan_status", [
  "uploading",
  "uploaded",
  "processing",
  "ready",
  "failed",
  "confirmed",
  "cancelled",
]);

// add: seen, not in the inventory. keep: seen and already tracked.
// remove: tracked in this location but not seen.
export const fridgeSuggestion = pgEnum("fridge_suggestion", ["add", "keep", "remove"]);

// What the user chose at confirm: added / skipped (an add), used / wasted /
// skipped (a remove). Null until confirmed, and for keeps.
export const fridgeDecision = pgEnum("fridge_decision", ["added", "used", "wasted", "skipped"]);

export const fridgeScans = pgTable(
  "fridge_scans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    uploadedBy: uuid("uploaded_by").references(() => profiles.id, { onDelete: "set null" }),
    // Object path in the "fridge-scans" bucket: `{household_id}/{scan_id}.jpg`.
    storagePath: text("storage_path").notNull().unique(),
    // Chosen by the user before the photo.
    location: storageLocation("location").notNull(),
    status: fridgeScanStatus("status").notNull().default("uploading"),
    // A short, user-friendly message (never a stack trace or API detail).
    error: text("error"),
    model: text("model"),
    parseMs: integer("parse_ms"),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    // Set once the photo is deleted from Storage.
    imageDeletedAt: timestamp("image_deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  // The daily limit counts a household's scans by created_at.
  (table) => [index("fridge_scans_household_created_idx").on(table.householdId, table.createdAt)],
).enableRLS();

export const fridgeScanDetections = pgTable(
  "fridge_scan_detections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    scanId: uuid("scan_id")
      .notNull()
      .references(() => fridgeScans.id, { onDelete: "cascade" }),
    // A plain food name ("Greek yogurt"); for a remove, the tracked item's name.
    name: text("name").notNull(),
    categorySlug: text("category_slug").references(() => categories.slug, {
      onDelete: "set null",
    }),
    // A rough count, when the photo made it clear.
    estimatedQuantity: numeric("estimated_quantity", { precision: 10, scale: 3, mode: "number" }),
    unit: text("unit", { enum: ITEM_UNITS }),
    // The AI's confidence (0–1). Null for removes (nothing was detected).
    confidence: real("confidence"),
    // keep / remove: the inventory item. Set null if that item is deleted.
    matchedItemId: uuid("matched_item_id").references(() => inventoryItems.id, {
      onDelete: "set null",
    }),
    suggestion: fridgeSuggestion("suggestion").notNull(),
    decision: fridgeDecision("decision"),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (table) => [
    index("fridge_scan_detections_scan_id_idx").on(table.scanId),
    index("fridge_scan_detections_matched_item_id_idx").on(table.matchedItemId),
    check(
      "fridge_scan_detections_unit_check",
      sql.raw(`"unit" is null or "unit" in (${ITEM_UNITS.map((u) => `'${u}'`).join(", ")})`),
    ),
    check(
      "fridge_scan_detections_confidence_check",
      sql`${table.confidence} is null or (${table.confidence} >= 0 and ${table.confidence} <= 1)`,
    ),
  ],
).enableRLS();

export type FridgeScan = typeof fridgeScans.$inferSelect;
export type FridgeScanStatus = (typeof fridgeScanStatus.enumValues)[number];
export type FridgeScanDetection = typeof fridgeScanDetections.$inferSelect;
export type FridgeSuggestion = (typeof fridgeSuggestion.enumValues)[number];
export type FridgeDecision = (typeof fridgeDecision.enumValues)[number];
