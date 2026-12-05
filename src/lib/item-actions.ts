"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { db } from "@/db";
import {
  categories,
  expirySource,
  itemEvents,
  itemStatus,
  storageLocation,
  type InventoryItem,
} from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { addDays, expiryAfterMove, isCalendarDate, today } from "@/lib/expiry";
import { getShelfLifeDays } from "@/lib/expiry-server";
import {
  deleteItemVersioned,
  getItemForUser,
  updateItemVersioned,
  VERSION_CONFLICT_MESSAGE,
  VersionConflictError,
} from "@/lib/item-access";
import {
  estimateWasteCents,
  eventSnapshot,
  isValidAmount,
  takeAmount,
  undoSnapshot,
} from "@/lib/item-math";
import { undoInTx, applyItemUse, type UndoToken } from "@/lib/item-use";
import { requestShelfLifeUpdate } from "@/lib/shelf-life-events";

// Actions on an existing item: used it all, used some, wasted, move, delete,
// and undo. Every action:
//  1. gets the user from the session (requireUser) and validates input (zod),
//  2. loads the item and checks the user is a member of ITS household
//     (getItemForUser; the household id never comes from the client),
//  3. changes the item with updateItemVersioned / deleteItemVersioned, which
//     only match the version the client last saw, bump it, and record the
//     user as the one who changed it (for the realtime broadcast),
//  4. writes the item_events row in the same transaction (except delete).

// The shared core of used / used some / undo (also used by "I cooked this").
export type { UndoToken } from "@/lib/item-use";

export type ItemActionResult =
  | { ok: true; message: string; undo?: UndoToken }
  | { ok: false; error: string; conflict?: boolean };

const itemRef = {
  itemId: z.uuid({ error: "Invalid item." }),
  version: z.int().positive(),
};

const amount = z
  .number({ error: "Enter an amount." })
  .positive({ error: "The amount must be more than 0." })
  .max(1_000_000);

// "Today" for expiry maths comes from the user's device. The server doesn't
// know their timezone, so it only accepts dates within a day of UTC today.
const deviceToday = z
  .string()
  .refine(isCalendarDate, { error: "Invalid date." })
  .refine((d) => d >= addDays(today("UTC"), -1) && d <= addDays(today("UTC"), 1), {
    error: "Check your device's date and try again.",
  });

/**
 * Shared wrapper: auth, validation, membership, an early version check, and
 * turning a VersionConflictError into a friendly result. Refreshes /inventory
 * after a successful action.
 */
async function withItem<T extends { itemId: string; version: number }>(
  schema: z.ZodType<T>,
  raw: unknown,
  run: (ctx: { userId: string; item: InventoryItem; input: T }) => Promise<ItemActionResult>,
): Promise<ItemActionResult> {
  const user = await requireUser();
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input." };
  }

  const item = await getItemForUser(user.id, parsed.data.itemId);
  if (!item) {
    revalidatePath("/inventory");
    return { ok: false, error: "This item no longer exists.", conflict: true };
  }
  if (item.version !== parsed.data.version) {
    revalidatePath("/inventory");
    return { ok: false, error: VERSION_CONFLICT_MESSAGE, conflict: true };
  }

  try {
    const result = await run({ userId: user.id, item, input: parsed.data });
    if (result.ok) revalidatePath("/inventory");
    return result;
  } catch (error) {
    if (error instanceof VersionConflictError) {
      revalidatePath("/inventory");
      return { ok: false, error: VERSION_CONFLICT_MESSAGE, conflict: true };
    }
    throw error;
  }
}

/** Adaptive expiry: re-learn this item's category + location (after commit). */
function learnFrom(item: InventoryItem, location = item.location) {
  requestShelfLifeUpdate([
    { householdId: item.householdId, categorySlug: item.categorySlug, location },
  ]);
}

function notActive(item: InventoryItem): ItemActionResult | null {
  return item.status === "active"
    ? null
    : { ok: false, error: "This item has already been used or wasted.", conflict: true };
}

// ------------------------------------------------------------- used it all

export async function markItemUsed(raw: { itemId: string; version: number }) {
  return withItem(z.object(itemRef), raw, async ({ userId, item, input }) => {
    const blocked = notActive(item);
    if (blocked) return blocked;
    const { message, undo } = await db.transaction((tx) =>
      applyItemUse(tx, { item, version: input.version, userId, amount: null }),
    );
    learnFrom(item);
    return { ok: true, message, undo };
  });
}

// --------------------------------------------------------------- used some

export async function markItemPartlyUsed(raw: { itemId: string; version: number; amount: number }) {
  return withItem(z.object({ ...itemRef, amount }), raw, async ({ userId, item, input }) => {
    const blocked = notActive(item);
    if (blocked) return blocked;
    if (!isValidAmount(input.amount, item.quantity)) {
      return { ok: false, error: `You can use up to ${item.quantity} ${item.unit}.` };
    }
    const { message, undo } = await db.transaction((tx) =>
      applyItemUse(tx, { item, version: input.version, userId, amount: input.amount }),
    );
    return { ok: true, message, undo };
  });
}

// ------------------------------------------------------------------ wasted

const wasteSchema = z.discriminatedUnion("mode", [
  z.object({ ...itemRef, mode: z.literal("all") }),
  z.object({ ...itemRef, mode: z.literal("some"), amount }),
]);

export async function wasteItem(
  raw:
    | { itemId: string; version: number; mode: "all" }
    | { itemId: string; version: number; mode: "some"; amount: number },
) {
  return withItem(wasteSchema, raw, async ({ userId, item, input }) => {
    const blocked = notActive(item);
    if (blocked) return blocked;

    const wastedAmount = input.mode === "all" ? item.quantity : input.amount;
    if (!isValidAmount(wastedAmount, item.quantity)) {
      return { ok: false, error: `You can waste up to ${item.quantity} ${item.unit}.` };
    }

    const [category] = await db
      .select({ avgPriceCents: categories.avgPriceCents })
      .from(categories)
      .where(eq(categories.slug, item.categorySlug))
      .limit(1);

    const estimate = estimateWasteCents({
      quantity: item.quantity,
      amount: wastedAmount,
      priceCents: item.priceCents,
      // Null (not 0) if the category is somehow missing: unknown, not free.
      categoryAvgPriceCents: category?.avgPriceCents ?? null,
    });
    const taken = takeAmount({
      quantity: item.quantity,
      priceCents: item.priceCents,
      amount: wastedAmount,
    });

    const { updated, eventId } = await db.transaction(async (tx) => {
      const updated = await updateItemVersioned(
        tx,
        item,
        input.version,
        userId,
        taken.finished
          ? { status: "wasted" }
          : { quantity: taken.remainingQuantity, priceCents: taken.remainingPriceCents },
      );
      const [event] = await tx
        .insert(itemEvents)
        .values({
          householdId: item.householdId,
          itemId: item.id,
          userId,
          type: "wasted",
          ...eventSnapshot(item, { quantity: wastedAmount, priceCents: estimate }),
        })
        .returning({ id: itemEvents.id });
      return { updated, eventId: event.id };
    });

    learnFrom(item);
    return {
      ok: true,
      message: taken.finished
        ? `Logged ${item.name} as wasted`
        : `Logged ${wastedAmount} ${item.unit} of ${item.name} as wasted`,
      undo: { itemId: item.id, eventId, version: updated.version, previous: undoSnapshot(item) },
    };
  });
}

// -------------------------------------------------------------------- move

const moveSchema = z.object({
  ...itemRef,
  location: z.enum(storageLocation.enumValues, { error: "Choose where to move it." }),
  today: deviceToday,
});

export async function moveItem(raw: z.input<typeof moveSchema>) {
  return withItem(moveSchema, raw, async ({ userId, item, input }) => {
    const blocked = notActive(item);
    if (blocked) return blocked;
    if (input.location === item.location) {
      return { ok: false, error: `It's already in the ${item.location}.` };
    }

    // Recomputed on the server with the shared helpers; the client's preview
    // is never trusted.
    const days = await getShelfLifeDays({
      householdId: item.householdId,
      categorySlug: item.categorySlug,
      location: input.location,
    });
    const next = expiryAfterMove({
      from: item.location,
      to: input.location,
      currentExpiryDate: item.expiryDate,
      currentExpirySource: item.expirySource,
      newLocationDays: days,
      today: input.today,
    });

    const { updated, eventId } = await db.transaction(async (tx) => {
      // A new date from the move: remember the days behind it. A kept date
      // isn't a prediction for the new location, so it has none.
      const predictedDays = next.expiryDate !== item.expiryDate ? days : null;
      const updated = await updateItemVersioned(tx, item, input.version, userId, {
        location: input.location,
        expiryDate: next.expiryDate,
        expirySource: next.expirySource,
        predictedDays,
      });
      const [event] = await tx
        .insert(itemEvents)
        .values({
          householdId: item.householdId,
          itemId: item.id,
          userId,
          type: "moved",
          ...eventSnapshot(updated),
          fromLocation: item.location,
          toLocation: input.location,
        })
        .returning({ id: itemEvents.id });
      return { updated, eventId: event.id };
    });

    return {
      ok: true,
      message: `Moved ${item.name} to the ${input.location}`,
      undo: { itemId: item.id, eventId, version: updated.version, previous: undoSnapshot(item) },
    };
  });
}

// ------------------------------------------------------------------ delete

// For mistakes only: hard-deletes the item and writes NO event, so it never
// counts as waste. Earlier events keep their snapshot (item_id becomes null).
export async function deleteItem(raw: { itemId: string; version: number }) {
  return withItem(z.object(itemRef), raw, async ({ userId, item, input }) => {
    await db.transaction(async (tx) => {
      await deleteItemVersioned(tx, item, input.version, userId);
    });
    return { ok: true, message: `Deleted ${item.name}` };
  });
}

// -------------------------------------------------------------------- undo

const undoSchema = z.object({
  ...itemRef,
  eventId: z.uuid(),
  previous: z.object({
    quantity: z.number().positive().max(1_000_000),
    status: z.enum(itemStatus.enumValues),
    location: z.enum(storageLocation.enumValues),
    expiryDate: z.string().refine(isCalendarDate),
    expirySource: z.enum(expirySource.enumValues),
    priceCents: z.int().nonnegative().max(100_000_000).nullable(),
    predictedDays: z.int().nonnegative().max(100_000).nullable().optional(),
  }),
});

/**
 * Reverses used it all / used some / wasted / move: restores the item's
 * previous values and deletes the event. Only the user who did the action can
 * undo it, only within a few minutes, and only if nobody has changed the item
 * since (version check).
 */
export async function undoItemAction(raw: UndoToken) {
  return withItem(undoSchema, raw, async ({ userId, item, input }) => {
    const undone = await db.transaction((tx) => undoInTx(tx, { item, userId, ...input }));
    if (!undone) return { ok: false, error: "It's too late to undo that." };
    // The undone use/waste may already have been learned from: recompute.
    learnFrom(item, input.previous.location);
    return { ok: true, message: `Undone: ${item.name} is back` };
  });
}
