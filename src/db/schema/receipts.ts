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
import { categories } from "./inventory";
import { profiles } from "./profiles";

// Receipt scanning. A photo goes to the private "receipts" Storage bucket at
// `{household_id}/{receipt_id}.jpg`, then a background job (Inngest) reads it
// with an AI model and fills receipt_lines. RLS is on with no policies on
// these tables: only server code (as the database owner) reads and writes
// them. See drizzle/0013_receipts_storage.sql for the bucket and its policy.

// uploading: row created, photo not uploaded yet (the only state in which the
//   upload policy lets the uploader write the photo).
// uploaded → processing → parsed | failed. confirmed: added to the inventory
//   (next step).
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
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("receipt_lines_receipt_position_unique").on(table.receiptId, table.position),
    check("receipt_lines_confidence_check", sql`${table.confidence} between 0 and 1`),
    check(
      "receipt_lines_unit_check",
      sql.raw(`"unit" in (${ITEM_UNITS.map((u) => `'${u}'`).join(", ")})`),
    ),
  ],
).enableRLS();

export type ReceiptStatus = (typeof receiptStatus.enumValues)[number];
export type Receipt = typeof receipts.$inferSelect;
export type NewReceipt = typeof receipts.$inferInsert;
export type ReceiptLine = typeof receiptLines.$inferSelect;
export type NewReceiptLine = typeof receiptLines.$inferInsert;
