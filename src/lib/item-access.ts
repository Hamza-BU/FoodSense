import "server-only";

import { and, eq, sql } from "drizzle-orm";

import { db } from "@/db";
import { inventoryItems, type InventoryItem, type NewInventoryItem } from "@/db/schema";
import { getMembership } from "@/lib/household";

// Shared helpers for every action on an existing inventory item.
//
// 1. getItemForUser(): loads the item and checks the user is a member of the
//    item's household. The household id comes from the item row, never from
//    the client.
// 2. updateItemVersioned() / deleteItemVersioned(): EVERY change to an item
//    goes through these. They only touch the row if its `version` is still the
//    one the client last saw, and bump the version on update. If someone else
//    changed the item in the meantime nothing matches, and they throw
//    VersionConflictError (rolling back the surrounding transaction).
//    They also record who made the change (`updated_by`, or for a delete the
//    transaction-local foodsense.actor_id setting), which the realtime trigger
//    broadcasts to the other household members. Updates that don't bump the
//    version aren't broadcast at all.

export const VERSION_CONFLICT_MESSAGE = "Someone else just changed this item. Refreshing…";

export class VersionConflictError extends Error {
  constructor() {
    super(VERSION_CONFLICT_MESSAGE);
    this.name = "VersionConflictError";
  }
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * The item, if it exists and the user belongs to its household; otherwise
 * null. (A missing item and someone else's item look the same to the caller,
 * so ids from other households reveal nothing.)
 */
export async function getItemForUser(
  userId: string,
  itemId: string,
): Promise<InventoryItem | null> {
  const [item] = await db
    .select()
    .from(inventoryItems)
    .where(eq(inventoryItems.id, itemId))
    .limit(1);
  if (!item) return null;
  const membership = await getMembership(userId, item.householdId);
  return membership ? item : null;
}

/**
 * Updates the item only if its version is still `expectedVersion`, increments
 * the version and sets `updated_by` to `userId`. Throws VersionConflictError
 * if no row matched.
 */
export async function updateItemVersioned(
  tx: Tx,
  item: Pick<InventoryItem, "id" | "householdId">,
  expectedVersion: number,
  userId: string,
  set: Partial<
    Omit<
      NewInventoryItem,
      "id" | "householdId" | "version" | "createdAt" | "createdBy" | "updatedBy"
    >
  >,
): Promise<InventoryItem> {
  const [updated] = await tx
    .update(inventoryItems)
    .set({ ...set, updatedBy: userId, version: sql`${inventoryItems.version} + 1` })
    .where(
      and(
        eq(inventoryItems.id, item.id),
        eq(inventoryItems.householdId, item.householdId),
        eq(inventoryItems.version, expectedVersion),
      ),
    )
    .returning();
  if (!updated) throw new VersionConflictError();
  return updated;
}

/**
 * Deletes the item only if its version is still `expectedVersion`. `userId`
 * is who deleted it: the realtime trigger reads it from the transaction-local
 * setting foodsense.actor_id (a deleted row has no updated_by to set).
 */
export async function deleteItemVersioned(
  tx: Tx,
  item: Pick<InventoryItem, "id" | "householdId">,
  expectedVersion: number,
  userId: string,
): Promise<void> {
  // is_local = true: only for this transaction (safe with the transaction pooler).
  await tx.execute(sql`select set_config('foodsense.actor_id', ${userId}, true)`);
  const deleted = await tx
    .delete(inventoryItems)
    .where(
      and(
        eq(inventoryItems.id, item.id),
        eq(inventoryItems.householdId, item.householdId),
        eq(inventoryItems.version, expectedVersion),
      ),
    )
    .returning({ id: inventoryItems.id });
  if (deleted.length === 0) throw new VersionConflictError();
}
