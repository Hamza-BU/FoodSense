import { sql } from "drizzle-orm";
import {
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
import { products } from "./products";
import { profiles } from "./profiles";

// RLS is on for these tables, with no policies: clients can't read or write
// them through the Data API. Server code connects as the database owner, so
// RLS doesn't block it. Realtime doesn't need policies here either: changes to
// inventory_items are broadcast by a trigger to a private per-household
// channel, authorized by a policy on realtime.messages
// (drizzle/0011_household_realtime.sql).

export const storageLocation = pgEnum("storage_location", ["fridge", "freezer", "pantry"]);
export const itemStatus = pgEnum("item_status", ["active", "used", "wasted"]);
// predicted: purchase_date + shelf_life_rules days (src/lib/expiry.ts).
// printed: the date on the pack. manual: the user typed a date.
export const expirySource = pgEnum("expiry_source", ["predicted", "printed", "manual"]);
export const itemEventType = pgEnum("item_event_type", [
  "added",
  "used",
  "partly_used",
  "wasted",
  "moved",
  "edited",
]);

// inventory_items.unit is text (not an enum) limited by a check constraint to
// ITEM_UNITS, so adding a unit is a check-constraint change, not an enum migration.
export { ITEM_UNITS, type ItemUnit } from "../constants";

// Reference data, filled by src/db/seed.ts. Not household-scoped.
export const categories = pgTable("categories", {
  slug: text("slug").primaryKey(),
  name: text("name").notNull(),
  defaultLocation: storageLocation("default_location").notNull(),
  // Rough average price of one item, for waste estimates later.
  avgPriceCents: integer("avg_price_cents").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
}).enableRLS();

// How many days a category keeps in a location. Filled by src/db/seed.ts.
// A missing (category, location) pair means "no rule": src/lib/expiry-server.ts
// falls back to a safe default.
export const shelfLifeRules = pgTable(
  "shelf_life_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // A rule only means something for its category, so it goes with it.
    categorySlug: text("category_slug")
      .notNull()
      .references(() => categories.slug, { onDelete: "cascade" }),
    location: storageLocation("location").notNull(),
    days: integer("days").notNull(),
    source: text("source").notNull(),
    notes: text("notes"),
  },
  (table) => [
    unique("shelf_life_rules_category_location_unique").on(table.categorySlug, table.location),
    check("shelf_life_rules_days_check", sql`${table.days} >= 0`),
  ],
).enableRLS();

export const inventoryItems = pgTable(
  "inventory_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    // restrict: a category that's still in use can't be deleted.
    categorySlug: text("category_slug")
      .notNull()
      .references(() => categories.slug, { onDelete: "restrict" }),
    quantity: numeric("quantity", { precision: 10, scale: 3, mode: "number" }).notNull(),
    unit: text("unit", { enum: ITEM_UNITS }).notNull(),
    location: storageLocation("location").notNull(),
    // Calendar dates, read and written as "YYYY-MM-DD" strings (no timezone).
    purchaseDate: date("purchase_date", { mode: "string" }).notNull(),
    expiryDate: date("expiry_date", { mode: "string" }).notNull(),
    expirySource: expirySource("expiry_source").notNull(),
    // The shelf-life days the latest prediction used (the household's adapted
    // days, see src/lib/adaptive-expiry.ts), or null when the expiry wasn't
    // predicted (printed / manual). Kept so we know what was predicted even
    // after later edits.
    predictedDays: integer("predicted_days"),
    // "Whose item is this". Null = shared, or the owner's account was deleted.
    ownerId: uuid("owner_id").references(() => profiles.id, { onDelete: "set null" }),
    status: itemStatus("status").notNull().default("active"),
    priceCents: integer("price_cents"),
    // The scanned barcode, if any (products.barcode). Set null if the product
    // row is ever deleted; the item itself stays.
    productBarcode: text("product_barcode").references(() => products.barcode, {
      onDelete: "set null",
    }),
    // Bumped on every edit, for resolving conflicting edits later.
    version: integer("version").notNull().default(1),
    createdBy: uuid("created_by").references(() => profiles.id, { onDelete: "set null" }),
    // Who made the latest insert/update (realtime shows it to the other
    // members: "Sam marked Milk as used"). Set by every write; see
    // updateItemVersioned(). Null for rows written before this column existed.
    updatedBy: uuid("updated_by").references(() => profiles.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index("inventory_items_household_status_expiry_idx").on(
      table.householdId,
      table.status,
      table.expiryDate,
    ),
    check(
      "inventory_items_unit_check",
      sql.raw(`"unit" in (${ITEM_UNITS.map((u) => `'${u}'`).join(", ")})`),
    ),
  ],
).enableRLS();

// History and waste log. Feeds the waste dashboard and adaptive predictions.
// Rows must outlive the item: item_id is set null when the item is deleted, and
// the item's details are copied in (snapshot) at the time of the event.
// category_slug is a plain snapshot value, not a foreign key, for the same reason.
export const itemEvents = pgTable(
  "item_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    itemId: uuid("item_id").references(() => inventoryItems.id, { onDelete: "set null" }),
    // Who did it. Null if their account was deleted.
    userId: uuid("user_id").references(() => profiles.id, { onDelete: "set null" }),
    type: itemEventType("type").notNull(),
    // Snapshot of the item at the time of the event.
    itemName: text("item_name").notNull(),
    categorySlug: text("category_slug").notNull(),
    quantity: numeric("quantity", { precision: 10, scale: 3, mode: "number" }).notNull(),
    unit: text("unit", { enum: ITEM_UNITS }).notNull(),
    location: storageLocation("location").notNull(),
    priceCents: integer("price_cents"),
    // The item's dates at the time of the event (null on events written
    // before these columns existed; adaptive expiry ignores those).
    purchaseDate: date("purchase_date", { mode: "string" }),
    expiryDate: date("expiry_date", { mode: "string" }),
    expirySource: expirySource("expiry_source"),
    predictedDays: integer("predicted_days"),
    // Only set for "moved" events.
    fromLocation: storageLocation("from_location"),
    toLocation: storageLocation("to_location"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("item_events_household_type_created_idx").on(
      table.householdId,
      table.type,
      table.createdAt,
    ),
    // Item history lookups, and keeps "set null" on item delete from scanning the table.
    index("item_events_item_id_idx").on(table.itemId),
  ],
).enableRLS();

// A household's learned shelf life for one category in one location
// (adaptive expiry, src/lib/adaptive-expiry.ts). Written only by the
// shelf-life background job (src/inngest/functions/shelf-life.ts) and the
// Reset buttons. Only rows whose days differ from base_days are adjustments;
// the job deletes a row when they match again, unless it remembers a reset
// (reset_at: events before it are ignored, so a reset sticks).
export const householdShelfLife = pgTable(
  "household_shelf_life",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    categorySlug: text("category_slug")
      .notNull()
      .references(() => categories.slug, { onDelete: "cascade" }),
    location: storageLocation("location").notNull(),
    // The adjusted days, and the base rule they were adjusted from.
    days: integer("days").notNull(),
    baseDays: integer("base_days").notNull(),
    // How many observations (finished items) it's based on.
    sampleCount: integer("sample_count").notNull(),
    // Set by "Reset": only events after it count for this row.
    resetAt: timestamp("reset_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    unique("household_shelf_life_household_category_location_unique").on(
      table.householdId,
      table.categorySlug,
      table.location,
    ),
    check("household_shelf_life_days_check", sql`${table.days} >= 0 and ${table.baseDays} >= 0`),
  ],
).enableRLS();

export type StorageLocation = (typeof storageLocation.enumValues)[number];
export type ItemStatus = (typeof itemStatus.enumValues)[number];
export type ExpirySource = (typeof expirySource.enumValues)[number];
export type ItemEventType = (typeof itemEventType.enumValues)[number];

export type Category = typeof categories.$inferSelect;
export type NewCategory = typeof categories.$inferInsert;
export type ShelfLifeRule = typeof shelfLifeRules.$inferSelect;
export type NewShelfLifeRule = typeof shelfLifeRules.$inferInsert;
export type InventoryItem = typeof inventoryItems.$inferSelect;
export type NewInventoryItem = typeof inventoryItems.$inferInsert;
export type HouseholdShelfLife = typeof householdShelfLife.$inferSelect;
export type ItemEvent = typeof itemEvents.$inferSelect;
export type NewItemEvent = typeof itemEvents.$inferInsert;
