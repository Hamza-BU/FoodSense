// "I cooked this": the payload and turning the user's selections into item
// updates. Pure (zod + item maths); tested in cooked.test.ts. The server
// action (cooked-actions.ts) applies the updates with the same code as the
// item actions (applyItemUse), all in one transaction.

import { z } from "zod";

import { isValidAmount, roundQuantity } from "@/lib/item-math";

const MAX_ITEMS = 40;

export const cookedSelectionSchema = z.object({
  itemId: z.uuid(),
  /** The version the client last saw (the same check as the item actions). */
  version: z.int().positive(),
  mode: z.enum(["all", "some"]),
  /** Required for "some". */
  amount: z.number().positive().max(1_000_000).optional(),
});
export type CookedSelection = z.infer<typeof cookedSelectionSchema>;

export const cookedPayloadSchema = z.object({
  selections: z.array(cookedSelectionSchema).min(1, { error: "Choose at least one item." }).max(MAX_ITEMS),
});

/** The parts of an inventory item this needs (as loaded on the server). */
export type CookedItem = {
  id: string;
  name: string;
  version: number;
  quantity: number;
  unit: string;
  status: "active" | "used" | "wasted";
};

/** One item to change: `amount` null = used it all; otherwise used some. */
export type CookedUpdate = { itemId: string; version: number; amount: number | null };

export type CookedPlan =
  | { ok: true; updates: CookedUpdate[] }
  | { ok: false; error: string; conflict: boolean };

/**
 * Checks each selection against the item as it is now and builds the updates:
 * - every item must exist in the household and still be active;
 * - its version must be the one the user saw (else: changed by someone else);
 * - "some" needs an amount from more than 0 up to what's there. Using the
 *   whole amount this way is still "used some" (the same as the item sheet:
 *   the item becomes used, with a partly_used event).
 * Any problem → no updates at all, with the item's name in the message.
 */
export function buildCookedUpdates(
  selections: readonly CookedSelection[],
  items: readonly CookedItem[],
): CookedPlan {
  const byId = new Map(items.map((item) => [item.id, item]));
  const seen = new Set<string>();
  const updates: CookedUpdate[] = [];

  for (const selection of selections) {
    if (seen.has(selection.itemId)) {
      return { ok: false, error: "The same item was chosen twice.", conflict: false };
    }
    seen.add(selection.itemId);

    const item = byId.get(selection.itemId);
    if (!item) {
      return { ok: false, error: "One of these items no longer exists. Refresh and try again.", conflict: true };
    }
    if (item.status !== "active") {
      return { ok: false, error: `${item.name} has already been used or wasted.`, conflict: true };
    }
    if (item.version !== selection.version) {
      return {
        ok: false,
        error: `Someone else just changed ${item.name}. Nothing was marked as used; check it and try again.`,
        conflict: true,
      };
    }

    if (selection.mode === "all") {
      updates.push({ itemId: item.id, version: item.version, amount: null });
      continue;
    }
    const amount = selection.amount;
    if (amount === undefined || !isValidAmount(amount, item.quantity)) {
      return {
        ok: false,
        error: `For ${item.name}, enter an amount up to ${item.quantity} ${item.unit}.`,
        conflict: false,
      };
    }
    updates.push({ itemId: item.id, version: item.version, amount: roundQuantity(amount) });
  }

  return { ok: true, updates };
}

/** "Nice! Marked 3 items as used" */
export function cookedMessage(count: number): string {
  return `Nice! Marked ${count} ${count === 1 ? "item" : "items"} as used`;
}
