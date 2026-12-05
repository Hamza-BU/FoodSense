import "server-only";

import { and, asc, eq, ilike, or, type SQL } from "drizzle-orm";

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
import type { ShelfLifeTable } from "@/lib/expiry";
import { escapeLike } from "@/lib/inventory-view";

// Inventory data access. Functions that take a household id must only be
// called with an id whose membership has already been verified (e.g. from
// requireActiveHousehold()).

export type CategoryOption = {
  slug: string;
  name: string;
  defaultLocation: StorageLocation;
};

export type { ShelfLifeTable } from "@/lib/expiry";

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
  /** Days the predicted date used (null if not predicted): for the "Adjusted for your household" note. */
  predictedDays: number | null;
  categorySlug: string;
  categoryName: string;
  ownerName: string | null;
};

/**
 * Active items in a household, soonest expiry first, matching the search
 * (case-insensitive, on the item name or the category name, with % and _ in
 * the input matched literally: the same rule as matchesSearch() in
 * inventory-view.ts, which the client applies to realtime changes).
 *
 * Every location is returned: the client filters by location (filterItems)
 * and counts the location chips from the same list, so the counts stay
 * correct as realtime changes arrive.
 */
export async function getActiveItems(
  householdId: string,
  { q }: { q?: string } = {},
): Promise<InventoryListItem[]> {
  const conditions: SQL[] = [
    eq(inventoryItems.householdId, householdId),
    eq(inventoryItems.status, "active"),
  ];
  if (q) {
    const pattern = `%${escapeLike(q)}%`;
    const match = or(ilike(inventoryItems.name, pattern), ilike(categories.name, pattern));
    if (match) conditions.push(match);
  }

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
      predictedDays: inventoryItems.predictedDays,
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
