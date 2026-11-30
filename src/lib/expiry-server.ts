import "server-only";

import { and, eq } from "drizzle-orm";

import { db } from "@/db";
import { shelfLifeRules, type StorageLocation } from "@/db/schema";
import { FALLBACK_SHELF_LIFE_DAYS } from "@/lib/expiry";

/**
 * How many days an item of this category keeps in this location, from
 * shelf_life_rules. If there's no rule (e.g. leafy greens in the pantry, or a
 * category added without rules), falls back to FALLBACK_SHELF_LIFE_DAYS:
 * 3 days fridge, 90 freezer, 30 pantry. These are deliberately cautious, so an
 * unknown item is flagged early rather than late.
 */
export async function getShelfLifeDays(
  categorySlug: string,
  location: StorageLocation,
): Promise<number> {
  const [rule] = await db
    .select({ days: shelfLifeRules.days })
    .from(shelfLifeRules)
    .where(
      and(eq(shelfLifeRules.categorySlug, categorySlug), eq(shelfLifeRules.location, location)),
    )
    .limit(1);

  return rule?.days ?? FALLBACK_SHELF_LIFE_DAYS[location];
}
