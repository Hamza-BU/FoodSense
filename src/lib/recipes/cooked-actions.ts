"use server";

import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { db } from "@/db";
import { inventoryItems, type InventoryItem } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { requireActiveHousehold } from "@/lib/household";
import { VersionConflictError } from "@/lib/item-access";
import { undoInTx, applyItemUse, type UndoToken } from "@/lib/item-use";
import { requestShelfLifeUpdate } from "@/lib/shelf-life-events";

import { buildCookedUpdates, cookedMessage, cookedPayloadSchema } from "./cooked";

// "I cooked this" on a recipe page: marks the chosen items as used (all or
// some) in ONE transaction, with exactly the same code as the item actions
// (applyItemUse: version check and bump, updated_by, item_events). If any item
// changed meanwhile, nothing is applied and the user is told which one.
// Only items of the active household (membership checked) can be used.

export type CookedResult =
  | { ok: true; message: string; count: number; undo: UndoToken[] }
  | { ok: false; error: string; conflict?: boolean };

/** Thrown inside the transaction to roll it all back, naming the item. */
class ItemConflict extends Error {
  constructor(readonly itemName: string) {
    super(`Conflict on ${itemName}`);
  }
}

function revalidateFood() {
  revalidatePath("/inventory");
  revalidatePath("/recipes", "layout"); // the list and every recipe page
}

async function householdItems(householdId: string, ids: string[]): Promise<InventoryItem[]> {
  if (ids.length === 0) return [];
  return db
    .select()
    .from(inventoryItems)
    .where(and(eq(inventoryItems.householdId, householdId), inArray(inventoryItems.id, ids)));
}

export async function markRecipeCooked(raw: unknown): Promise<CookedResult> {
  const user = await requireUser();
  const parsed = cookedPayloadSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input." };

  // Verifies membership; items from any other household simply aren't found.
  const household = await requireActiveHousehold();
  const selections = parsed.data.selections;
  const items = await householdItems(household.id, selections.map((s) => s.itemId));

  const plan = buildCookedUpdates(selections, items);
  if (!plan.ok) {
    if (plan.conflict) revalidateFood();
    return { ok: false, error: plan.error, conflict: plan.conflict };
  }

  const byId = new Map(items.map((item) => [item.id, item]));
  let undo: UndoToken[];
  try {
    undo = await db.transaction(async (tx) => {
      const tokens: UndoToken[] = [];
      for (const update of plan.updates) {
        const item = byId.get(update.itemId)!;
        try {
          const result = await applyItemUse(tx, {
            item,
            version: update.version,
            userId: user.id,
            amount: update.amount,
          });
          tokens.push(result.undo);
        } catch (error) {
          if (error instanceof VersionConflictError) throw new ItemConflict(item.name);
          throw error;
        }
      }
      return tokens;
    });
  } catch (error) {
    if (error instanceof ItemConflict) {
      revalidateFood();
      return {
        ok: false,
        conflict: true,
        error: `Someone else just changed ${error.itemName}. Nothing was marked as used; check it and try again.`,
      };
    }
    console.error("[FoodSense] markRecipeCooked failed", error);
    return { ok: false, error: "Couldn't save that. Please try again." };
  }

  revalidateFood();
  // Adaptive expiry: one request per category + location (deduplicated).
  requestShelfLifeUpdate(
    plan.updates.map((u) => {
      const item = byId.get(u.itemId)!;
      return { householdId: item.householdId, categorySlug: item.categorySlug, location: item.location };
    }),
  );
  return { ok: true, count: undo.length, message: cookedMessage(undo.length), undo };
}

const undoTokenSchema = z.object({
  itemId: z.uuid(),
  eventId: z.uuid(),
  version: z.int().positive(),
  previous: z.object({
    quantity: z.number().positive().max(1_000_000),
    status: z.enum(["active", "used", "wasted"]),
    location: z.enum(["fridge", "freezer", "pantry"]),
    expiryDate: z.iso.date(),
    expirySource: z.enum(["predicted", "printed", "manual"]),
    priceCents: z.int().nonnegative().max(100_000_000).nullable(),
    predictedDays: z.int().nonnegative().max(100_000).nullable().optional(),
  }),
});

/** Undo for "I cooked this": restores every item, all or nothing. */
export async function undoRecipeCooked(raw: unknown): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  const user = await requireUser();
  const parsed = z.array(undoTokenSchema).min(1).max(40).safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Invalid input." };

  const household = await requireActiveHousehold();
  const tokens = parsed.data;
  const items = await householdItems(household.id, tokens.map((t) => t.itemId));
  const byId = new Map(items.map((item) => [item.id, item]));

  try {
    await db.transaction(async (tx) => {
      for (const token of tokens) {
        const item = byId.get(token.itemId);
        if (!item) throw new ItemConflict("an item");
        const undone = await undoInTx(tx, { item, userId: user.id, ...token });
        if (!undone) throw new Error("too_late");
      }
    });
  } catch (error) {
    revalidateFood();
    if (error instanceof ItemConflict || error instanceof VersionConflictError) {
      return { ok: false, error: "Something changed since then, so this can't be undone." };
    }
    if (error instanceof Error && error.message === "too_late") {
      return { ok: false, error: "It's too late to undo that." };
    }
    console.error("[FoodSense] undoRecipeCooked failed", error);
    return { ok: false, error: "Couldn't undo that. Please try again." };
  }

  revalidateFood();
  requestShelfLifeUpdate(
    items.map((item) => ({
      householdId: item.householdId,
      categorySlug: item.categorySlug,
      location: item.location,
    })),
  );
  return { ok: true, message: tokens.length === 1 ? "Undone: the item is back" : `Undone: ${tokens.length} items are back` };
}
