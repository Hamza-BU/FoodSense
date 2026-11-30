import "server-only";

import { eq } from "drizzle-orm";

import { db } from "@/db";
import { shelfLifeRules, type StorageLocation } from "@/db/schema";
import { resolveShelfLifeDays, type CategoryShelfLife } from "@/lib/expiry";

/**
 * How many days an item of this category keeps in this location. Loads all
 * of the category's shelf_life_rules and hands them to resolveShelfLifeDays(),
 * the same function the add form's preview uses, so the two always agree.
 * With no rule for this location it doesn't fall back to a generic default:
 * perishable categories get 0 days, others their shortest rule anywhere.
 */
export async function getShelfLifeDays(
  categorySlug: string,
  location: StorageLocation,
): Promise<number> {
  const rows = await db
    .select({ location: shelfLifeRules.location, days: shelfLifeRules.days })
    .from(shelfLifeRules)
    .where(eq(shelfLifeRules.categorySlug, categorySlug));

  const rules: CategoryShelfLife = {};
  for (const row of rows) rules[row.location] = row.days;

  return resolveShelfLifeDays({ categorySlug, location, rules }).days;
}
