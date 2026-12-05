import "server-only";

import { and, eq, gt, inArray, sql } from "drizzle-orm";

import type { db } from "@/db";
import { itemEvents, type InventoryItem } from "@/db/schema";
import { updateItemVersioned } from "@/lib/item-access";
import { eventSnapshot, takeAmount, undoSnapshot, type UndoSnapshot } from "@/lib/item-math";

// The core of "used it all", "used some" and "undo", inside a transaction the
// caller owns. Used by the item actions (src/lib/item-actions.ts: one item)
// and "I cooked this" (src/lib/recipes/cooked-actions.ts: several items in
// ONE transaction). Same rules everywhere: the version check and bump and
// updated_by (updateItemVersioned, which throws VersionConflictError), and an
// item_events row per change. Callers check membership and that the item is
// active first.

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Lets the client reverse an action: restore `previous` and delete the event. */
export type UndoToken = {
  itemId: string;
  eventId: string;
  /** The item's version after the action. Undo only works if it's unchanged. */
  version: number;
  previous: UndoSnapshot;
};

export const UNDO_WINDOW_MINUTES = 10;

/**
 * Uses an item: all of it (`amount` null → status used, event "used"), or
 * some (`amount` → quantity and price reduced, event "partly_used"; status
 * used if nothing is left). `amount` must already be valid (isValidAmount).
 */
export async function applyItemUse(
  tx: Tx,
  { item, version, userId, amount }: { item: InventoryItem; version: number; userId: string; amount: number | null },
): Promise<{ message: string; undo: UndoToken; finished: boolean }> {
  if (amount === null) {
    const updated = await updateItemVersioned(tx, item, version, userId, { status: "used" });
    const [event] = await tx
      .insert(itemEvents)
      .values({
        householdId: item.householdId,
        itemId: item.id,
        userId,
        type: "used",
        ...eventSnapshot(item),
      })
      .returning({ id: itemEvents.id });
    return {
      message: `Used up ${item.name}`,
      finished: true,
      undo: { itemId: item.id, eventId: event.id, version: updated.version, previous: undoSnapshot(item) },
    };
  }

  const taken = takeAmount({ quantity: item.quantity, priceCents: item.priceCents, amount });
  const updated = await updateItemVersioned(
    tx,
    item,
    version,
    userId,
    // Nothing left: the item is used up. (It keeps its last quantity; the
    // events record what happened to it.)
    taken.finished
      ? { status: "used" }
      : { quantity: taken.remainingQuantity, priceCents: taken.remainingPriceCents },
  );
  const [event] = await tx
    .insert(itemEvents)
    .values({
      householdId: item.householdId,
      itemId: item.id,
      userId,
      type: "partly_used",
      ...eventSnapshot(item, { quantity: amount, priceCents: taken.takenPriceCents }),
    })
    .returning({ id: itemEvents.id });
  return {
    message: taken.finished ? `Used up ${item.name}` : `Used ${amount} ${item.unit} of ${item.name}`,
    finished: taken.finished,
    undo: { itemId: item.id, eventId: event.id, version: updated.version, previous: undoSnapshot(item) },
  };
}

/**
 * Reverses used / used some / wasted / move: restores the previous values and
 * deletes the event. Only the user who did it, within UNDO_WINDOW_MINUTES, and
 * only if nobody changed the item since (version check). False = too late.
 */
export async function undoInTx(
  tx: Tx,
  {
    item,
    userId,
    eventId,
    version,
    previous,
  }: { item: InventoryItem; userId: string; eventId: string; version: number; previous: UndoSnapshot },
): Promise<boolean> {
  const [event] = await tx
    .select({ id: itemEvents.id })
    .from(itemEvents)
    .where(
      and(
        eq(itemEvents.id, eventId),
        eq(itemEvents.itemId, item.id),
        eq(itemEvents.householdId, item.householdId),
        eq(itemEvents.userId, userId),
        inArray(itemEvents.type, ["used", "partly_used", "wasted", "moved"]),
        gt(itemEvents.createdAt, sql`now() - make_interval(mins => ${UNDO_WINDOW_MINUTES})`),
      ),
    )
    .limit(1);
  if (!event) return false;
  await updateItemVersioned(tx, item, version, userId, previous);
  await tx.delete(itemEvents).where(eq(itemEvents.id, event.id));
  return true;
}
