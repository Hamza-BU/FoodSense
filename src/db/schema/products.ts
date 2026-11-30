import { sql } from "drizzle-orm";
import { check, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

import { categories } from "./inventory";
import { profiles } from "./profiles";

// Barcode → product details, shared by every household. A cache of Open Food
// Facts lookups (found and not found), plus products users added themselves
// when OFF didn't know them. See src/lib/barcode-actions.ts for the lookup
// order. RLS is on, with no policies yet (server code bypasses RLS).

export const productSource = pgEnum("product_source", ["open_food_facts", "user"]);
export const productLookupStatus = pgEnum("product_lookup_status", ["found", "not_found"]);

export const products = pgTable(
  "products",
  {
    // Canonical form from normalizeBarcode() (src/lib/barcode.ts): EAN-13, or
    // EAN-8 (UPC-A/UPC-E are stored as 13-digit EAN with a leading 0).
    barcode: text("barcode").primaryKey(),
    // Null only for "not_found" rows (see the check constraint).
    name: text("name"),
    brand: text("brand"),
    // As printed, e.g. "1 L", "500 g".
    packageQuantity: text("package_quantity"),
    imageUrl: text("image_url"),
    // Our category, mapped from offCategories (or chosen by the user).
    categorySlug: text("category_slug").references(() => categories.slug, {
      onDelete: "set null",
    }),
    // Raw Open Food Facts categories_tags, e.g. {"en:dairies","en:yogurts"}.
    offCategories: text("off_categories").array(),
    source: productSource("source").notNull(),
    lookupStatus: productLookupStatus("lookup_status").notNull(),
    // Who added it (source = user). Null for OFF rows or a deleted account.
    createdBy: uuid("created_by").references(() => profiles.id, { onDelete: "set null" }),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    check("products_barcode_digits_check", sql`${table.barcode} ~ '^[0-9]{8,14}$'`),
    check(
      "products_found_has_name_check",
      sql`${table.lookupStatus} = 'not_found' OR ${table.name} IS NOT NULL`,
    ),
  ],
).enableRLS();

export type Product = typeof products.$inferSelect;
export type NewProduct = typeof products.$inferInsert;
export type ProductSource = (typeof productSource.enumValues)[number];
export type ProductLookupStatus = (typeof productLookupStatus.enumValues)[number];
