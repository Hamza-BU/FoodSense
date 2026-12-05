import "server-only";

import { and, asc, eq, ne } from "drizzle-orm";

import { db } from "@/db";
import {
  categories,
  householdShelfLife,
  households,
  shelfLifeRules,
  type StorageLocation,
} from "@/db/schema";
import {
  applyAdjustments,
  resolveHouseholdDays,
  type HouseholdShelfLife,
  type ShelfLifeAdjustments,
} from "@/lib/adaptive-expiry";
import type { ShelfLifeTable } from "@/lib/expiry";
import { getShelfLifeTable } from "@/lib/inventory";

// The shelf life a household's predictions use: the base rules
// (shelf_life_rules) with the household's learned days in place
// (household_shelf_life, unless the household turned learning off).
// Callers must pass a household id whose membership they've verified.

/** The household's learned days (empty if it has learning turned off). */
export async function getHouseholdAdjustments(
  householdId: string,
  categorySlug?: string,
): Promise<ShelfLifeAdjustments> {
  const rows = await db
    .select({
      categorySlug: householdShelfLife.categorySlug,
      location: householdShelfLife.location,
      days: householdShelfLife.days,
      baseDays: householdShelfLife.baseDays,
      sampleCount: householdShelfLife.sampleCount,
    })
    .from(householdShelfLife)
    .innerJoin(households, eq(households.id, householdShelfLife.householdId))
    .where(
      and(
        eq(householdShelfLife.householdId, householdId),
        eq(households.learnShelfLife, true),
        // A row equal to the base rule only remembers a reset: not an adjustment.
        ne(householdShelfLife.days, householdShelfLife.baseDays),
        categorySlug ? eq(householdShelfLife.categorySlug, categorySlug) : undefined,
      ),
    );
  const adjustments: ShelfLifeAdjustments = {};
  for (const row of rows) {
    (adjustments[row.categorySlug] ??= {})[row.location] = {
      days: row.days,
      baseDays: row.baseDays,
      sampleCount: row.sampleCount,
    };
  }
  return adjustments;
}

/**
 * Everything the add/edit/receipt/move previews need to predict exactly like
 * the server: the effective rules for this household, and which are learned.
 */
export async function getHouseholdShelfLife(householdId: string): Promise<HouseholdShelfLife> {
  const [base, adjustments] = await Promise.all([
    getShelfLifeTable(),
    getHouseholdAdjustments(householdId),
  ]);
  return { rules: applyAdjustments(base, adjustments), adjustments };
}

/**
 * How many days an item of this category keeps in this location, for this
 * household. Loads the category's shelf_life_rules and the household's
 * learned days and hands them to resolveHouseholdDays() (resolveShelfLifeDays
 * on the effective rules), the same function the form previews use, so the
 * two always agree. With no rule for this location it doesn't fall back to a
 * generic default: perishable categories get 0 days, others their shortest
 * rule anywhere.
 */
export async function getShelfLifeDays({
  householdId,
  categorySlug,
  location,
}: {
  householdId: string;
  categorySlug: string;
  location: StorageLocation;
}): Promise<number> {
  const [rows, adjustments] = await Promise.all([
    db
      .select({ location: shelfLifeRules.location, days: shelfLifeRules.days })
      .from(shelfLifeRules)
      .where(eq(shelfLifeRules.categorySlug, categorySlug)),
    getHouseholdAdjustments(householdId, categorySlug),
  ]);

  const base: ShelfLifeTable = { [categorySlug]: {} };
  for (const row of rows) base[categorySlug][row.location] = row.days;

  return resolveHouseholdDays({
    categorySlug,
    location,
    shelfLife: { rules: applyAdjustments(base, adjustments), adjustments },
  }).days;
}

export type LearnedShelfLifeRow = {
  categorySlug: string;
  categoryName: string;
  location: StorageLocation;
  days: number;
  baseDays: number;
  sampleCount: number;
};

/**
 * For Household settings: whether the household learns, and its learned
 * values (only those that differ from the base rule), in category order.
 */
export async function getLearnedShelfLife(
  householdId: string,
): Promise<{ learn: boolean; rows: LearnedShelfLifeRow[] }> {
  const [[household], rows] = await Promise.all([
    db
      .select({ learn: households.learnShelfLife })
      .from(households)
      .where(eq(households.id, householdId))
      .limit(1),
    db
      .select({
        categorySlug: householdShelfLife.categorySlug,
        categoryName: categories.name,
        location: householdShelfLife.location,
        days: householdShelfLife.days,
        baseDays: householdShelfLife.baseDays,
        sampleCount: householdShelfLife.sampleCount,
      })
      .from(householdShelfLife)
      .innerJoin(categories, eq(categories.slug, householdShelfLife.categorySlug))
      .where(
        and(
          eq(householdShelfLife.householdId, householdId),
          ne(householdShelfLife.days, householdShelfLife.baseDays),
        ),
      )
      .orderBy(asc(categories.sortOrder), asc(householdShelfLife.location)),
  ]);
  return { learn: household?.learn ?? true, rows };
}
