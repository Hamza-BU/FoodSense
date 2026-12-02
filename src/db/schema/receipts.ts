import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { ITEM_UNITS } from "../constants";
import { households } from "./households";
import { categories, storageLocation } from "./inventory";
import { profiles } from "./profiles";

// Receipt scanning. A photo goes to the private "receipts" Storage bucket at
// `{household_id}/{receipt_id}.jpg`, then a background job (Inngest) reads it
// with an AI model and fills receipt_lines. RLS is on with no policies on
// these tables: only server code (as the database owner) reads and writes
// them. See drizzle/0013_receipts_storage.sql for the bucket and its policy.

// uploading: row created, photo not uploaded yet (the only state in which the
//   upload policy lets the uploader write the photo).
// uploaded → processing → parsed | failed. confirmed: the user reviewed it
//   and its items were added to the inventory (confirmReceipt).
export const receiptStatus = pgEnum("receipt_status", [
  "uploading",
  "uploaded",
  "processing",
  "parsed",
  "failed",
  "confirmed",
]);

export const receipts = pgTable(
  "receipts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    // Null once the uploader's account is deleted; the receipt stays with the household.
    uploadedBy: uuid("uploaded_by").references(() => profiles.id, { onDelete: "set null" }),
    // Object path in the "receipts" bucket: `{household_id}/{receipt_id}.jpg`.
    storagePath: text("storage_path").notNull().unique(),
    status: receiptStatus("status").notNull().default("uploading"),
    storeName: text("store_name"),
    purchaseDate: date("purchase_date", { mode: "string" }),
    // A short, user-friendly message (never a stack trace or API detail).
    error: text("error"),
    // Which AI model read it, and how long that took.
    model: text("model"),
    parseMs: integer("parse_ms"),
    // Share (0–1) of the AI's food lines the user kept unchanged when
    // confirming (see measureAccuracy in src/lib/receipt-review.ts). Null
    // until confirmed, or if the AI found no food lines.
    accuracy: numeric("accuracy", { precision: 4, scale: 3, mode: "number" }),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    // When the photo was deleted from Storage (after confirming, or by the
    // daily cleanup). Null = the photo may still exist.
    imageDeletedAt: timestamp("image_deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [index("receipts_household_created_idx").on(table.householdId, table.createdAt)],
).enableRLS();

export const receiptLines = pgTable(
  "receipt_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    receiptId: uuid("receipt_id")
      .notNull()
      .references(() => receipts.id, { onDelete: "cascade" }),
    // Order on the receipt, from 0.
    position: integer("position").notNull(),
    // The line as printed, e.g. "GV 2% MLK GAL".
    rawText: text("raw_text").notNull(),
    // name / category_slug / quantity / unit / is_food are what the review
    // screen starts from: the AI's answer, with a saved correction applied
    // (applied_correction). The ai_* columns keep the AI's own answer,
    // written once by the parsing job and never changed; final_* hold what
    // the user confirmed.
    // Plain product name, e.g. "Great Value 2% milk". Null if unknown.
    name: text("name"),
    categorySlug: text("category_slug").references(() => categories.slug, {
      onDelete: "set null",
    }),
    quantity: numeric("quantity", { precision: 10, scale: 3, mode: "number" }).notNull(),
    unit: text("unit", { enum: ITEM_UNITS }).notNull(),
    // The line total. Negative for discounts/coupons.
    priceCents: integer("price_cents"),
    // False for bags, tax, discounts, totals, payment lines and non-food items.
    isFood: boolean("is_food").notNull(),
    // The model's confidence in this line, 0–1.
    confidence: numeric("confidence", { precision: 4, scale: 3, mode: "number" }).notNull(),

    // The AI's original answer (plain values, not foreign keys, so they
    // survive category changes). Null on lines read before these existed.
    aiName: text("ai_name"),
    aiCategorySlug: text("ai_category_slug"),
    aiQuantity: numeric("ai_quantity", { precision: 10, scale: 3, mode: "number" }),
    aiIsFood: boolean("ai_is_food"),
    // True if a saved receipt_corrections row filled name/category/unit/location.
    appliedCorrection: boolean("applied_correction").notNull().default(false),
    // Where the review screen puts it: a saved correction's location. Null =
    // the category's default location.
    suggestedLocation: storageLocation("suggested_location"),

    // What the user confirmed. final_included is null until the receipt is
    // confirmed, then true (added to the inventory) or false (left out); the
    // other final_* columns are set only for included lines.
    finalIncluded: boolean("final_included"),
    finalName: text("final_name"),
    finalCategorySlug: text("final_category_slug"),
    finalQuantity: numeric("final_quantity", { precision: 10, scale: 3, mode: "number" }),
    finalUnit: text("final_unit", { enum: ITEM_UNITS }),
    finalLocation: storageLocation("final_location"),
    finalPriceCents: integer("final_price_cents"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("receipt_lines_receipt_position_unique").on(table.receiptId, table.position),
    check("receipt_lines_confidence_check", sql`${table.confidence} between 0 and 1`),
    check(
      "receipt_lines_unit_check",
      sql.raw(`"unit" in (${ITEM_UNITS.map((u) => `'${u}'`).join(", ")})`),
    ),
    check(
      "receipt_lines_final_unit_check",
      sql.raw(`"final_unit" is null or "final_unit" in (${ITEM_UNITS.map((u) => `'${u}'`).join(", ")})`),
    ),
  ],
).enableRLS();

// What a household taught us about receipt lines: when the user changes the
// AI's name or category for a line, the next receipt with the same line (same
// store, same normalized text; see src/lib/receipt-keys.ts) is filled from
// here. Per household: private, and one household's habits never affect
// another's. RLS on, no policies (server code only).
export const receiptCorrections = pgTable(
  "receipt_corrections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    // normalizeStoreKey(store name); "" when the receipt had no store name.
    storeKey: text("store_key").notNull().default(""),
    // normalizeRawKey(raw line text).
    rawKey: text("raw_key").notNull(),
    name: text("name").notNull(),
    categorySlug: text("category_slug").references(() => categories.slug, {
      onDelete: "set null",
    }),
    // Only set when the user changed the unit (and only count-like units are applied).
    unit: text("unit", { enum: ITEM_UNITS }),
    // Where the household keeps it, when that's not the category's usual
    // place (e.g. bananas in the pantry). Null = the category's default.
    location: storageLocation("location"),
    // How many later receipt lines it filled in.
    timesUsed: integer("times_used").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    unique("receipt_corrections_household_store_raw_unique").on(
      table.householdId,
      table.storeKey,
      table.rawKey,
    ),
    check("receipt_corrections_raw_key_check", sql`${table.rawKey} <> ''`),
    check(
      "receipt_corrections_unit_check",
      sql.raw(`"unit" is null or "unit" in (${ITEM_UNITS.map((u) => `'${u}'`).join(", ")})`),
    ),
  ],
).enableRLS();

export type ReceiptStatus = (typeof receiptStatus.enumValues)[number];
export type Receipt = typeof receipts.$inferSelect;
export type NewReceipt = typeof receipts.$inferInsert;
export type ReceiptLine = typeof receiptLines.$inferSelect;
export type NewReceiptLine = typeof receiptLines.$inferInsert;
export type ReceiptCorrection = typeof receiptCorrections.$inferSelect;
