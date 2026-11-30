import { sql } from "drizzle-orm";
import { check, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

import { categories, storageLocation } from "./inventory";
import { profiles } from "./profiles";

// Produce PLU codes (the 4-digit number on fruit and vegetable stickers),
// shared by every household. Seeded from the official IFPS list
// (src/db/seed.ts), plus codes users name themselves. Never looked up on Open
// Food Facts. Organic codes ("9" + code) are stored once, as the 4-digit code.
// RLS is on, with no policies yet (server code bypasses RLS).

export const pluSource = pgEnum("plu_source", ["seed", "user"]);

export const pluCodes = pgTable(
  "plu_codes",
  {
    // 4 digits, 3000-4999 (conventional produce).
    code: text("code").primaryKey(),
    // e.g. "Bananas", "Gala apples".
    name: text("name").notNull(),
    categorySlug: text("category_slug").references(() => categories.slug, {
      onDelete: "set null",
    }),
    // Where this produce belongs when it differs from its category's default
    // (bananas, onions and potatoes go in the pantry, not the fridge).
    defaultLocation: storageLocation("default_location"),
    source: pluSource("source").notNull(),
    // Who added it (source = user). Null for seed rows or a deleted account.
    createdBy: uuid("created_by").references(() => profiles.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    check("plu_codes_code_check", sql`${table.code} ~ '^[34][0-9]{3}$'`),
  ],
).enableRLS();

export type PluCode = typeof pluCodes.$inferSelect;
export type NewPluCode = typeof pluCodes.$inferInsert;
export type PluSource = (typeof pluSource.enumValues)[number];
