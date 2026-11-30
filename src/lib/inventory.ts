import "server-only";

import { and, asc, count, eq, ilike, or, type SQL } from "drizzle-orm";

import { db } from "@/db";
import {
  categories,
  inventoryItems,
  profiles,
  shelfLifeRules,
  type ExpirySource,
  type ItemUnit,
  type StorageLocation,
} from "@/db/schema";
import type { CategoryShelfLife } from "@/lib/expiry";
import { escapeLike } from "@/lib/inventory-view";

// Inventory data access. Functions that take a household id must only be
// called with an id whose membership has already been verified (e.g. from
// requireActiveHousehold()).

export type CategoryOption = {
  slug: string;
  name: string;
  defaultLocation: StorageLocation;
};

/** Days per location for each category slug. Missing = no rule (see resolveShelfLifeDays). */
export type ShelfLifeTable = Record<string, CategoryShelfLife>;

export async function getCategories(): Promise<CategoryOption[]> {
  return db
    .select({
      slug: categories.slug,
      name: categories.name,
      defaultLocation: categories.defaultLocation,
    })
    .from(categories)
    .orderBy(asc(categories.sortOrder), asc(categories.name));
}

export async function getShelfLifeTable(): Promise<ShelfLifeTable> {
  const rows = await db
    .select({
      categorySlug: shelfLifeRules.categorySlug,
      location: shelfLifeRules.location,
      days: shelfLifeRules.days,
    })
    .from(shelfLifeRules);

  const table: ShelfLifeTable = {};
  for (const row of rows) {
    (table[row.categorySlug] ??= {})[row.location] = row.days;
  }
  return table;
}

export type InventoryListItem = {
  id: string;
  /** Sent back with every action, for the version check. */
  version: number;
  name: string;
  quantity: number;
  unit: ItemUnit;
  location: StorageLocation;
  purchaseDate: string;
  expiryDate: string;
  expirySource: ExpirySource;
  categorySlug: string;
  categoryName: string;
  ownerName: string | null;
};

export type InventoryFilters = {
  /** Search text (already trimmed); "" = no search. */
  q?: string;
  /** Only this location; null/undefined = all. */
  loc?: StorageLocation | null;
};

/**
 * WHERE conditions shared by the list and the counts: always this household's
 * active items, plus the search (case-insensitive, on the item name or the
 * category name, with % and _ in the input matched literally).
 */
function searchConditions(householdId: string, q: string | undefined): SQL[] {
  const conditions = [
    eq(inventoryItems.householdId, householdId),
    eq(inventoryItems.status, "active"),
  ];
  if (q) {
    const pattern = `%${escapeLike(q)}%`;
    const match = or(ilike(inventoryItems.name, pattern), ilike(categories.name, pattern));
    if (match) conditions.push(match);
  }
  return conditions;
}

/** Active items in a household, soonest expiry first, filtered by search and location. */
export async function getActiveItems(
  householdId: string,
  { q, loc }: InventoryFilters = {},
): Promise<InventoryListItem[]> {
  const conditions = searchConditions(householdId, q);
  if (loc) conditions.push(eq(inventoryItems.location, loc));

  const rows = await db
    .select({
      id: inventoryItems.id,
      version: inventoryItems.version,
      name: inventoryItems.name,
      quantity: inventoryItems.quantity,
      unit: inventoryItems.unit,
      location: inventoryItems.location,
      purchaseDate: inventoryItems.purchaseDate,
      expiryDate: inventoryItems.expiryDate,
      expirySource: inventoryItems.expirySource,
      categorySlug: inventoryItems.categorySlug,
      categoryName: categories.name,
      ownerId: inventoryItems.ownerId,
      ownerName: profiles.displayName,
    })
    .from(inventoryItems)
    .innerJoin(categories, eq(categories.slug, inventoryItems.categorySlug))
    .leftJoin(profiles, eq(profiles.id, inventoryItems.ownerId))
    .where(and(...conditions))
    .orderBy(
      asc(inventoryItems.expiryDate),
      asc(inventoryItems.name),
      asc(inventoryItems.createdAt),
    );

  return rows.map(({ ownerId, ownerName, ...row }) => ({
    ...row,
    ownerName: ownerId ? (ownerName ?? "Unnamed member") : null,
  }));
}

/**
 * How many active items match the search in each location (for the location
 * chips). Ignores the location filter, so every chip shows its own count.
 */
export async function getLocationCounts(
  householdId: string,
  q?: string,
): Promise<Record<StorageLocation, number>> {
  const rows = await db
    .select({ location: inventoryItems.location, count: count() })
    .from(inventoryItems)
    .innerJoin(categories, eq(categories.slug, inventoryItems.categorySlug))
    .where(and(...searchConditions(householdId, q)))
    .groupBy(inventoryItems.location);

  const counts: Record<StorageLocation, number> = { fridge: 0, freezer: 0, pantry: 0 };
  for (const row of rows) counts[row.location] = row.count;
  return counts;
}
