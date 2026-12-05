// Pure maths for item actions (used some, wasted, undo). No database access,
// so it's unit-tested directly and safe to import anywhere.
//
// price_cents on an item is the value of what's LEFT: when part of an item is
// used or wasted, the price is scaled down with the quantity. That way an
// estimate for "wasted the rest" is always price_cents * amount / quantity,
// however many partial uses came before.

import type { CalendarDate } from "./expiry";

type Location = "fridge" | "freezer" | "pantry";
type ItemStatus = "active" | "used" | "wasted";
type ExpirySource = "predicted" | "printed" | "manual";

/** Quantities are numeric(10, 3): round to 3 decimals to avoid 0.30000000000000004. */
export function roundQuantity(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** Whether `amount` is a valid partial amount of `quantity`: more than 0, no more than all of it. */
export function isValidAmount(amount: number, quantity: number): boolean {
  return Number.isFinite(amount) && amount > 0 && roundQuantity(amount) <= roundQuantity(quantity);
}

/**
 * Takes `amount` away from an item (used some / wasted some).
 * Returns what's left and splits the price between the part taken and the rest,
 * so the two always add up to the original price.
 */
export function takeAmount({
  quantity,
  priceCents,
  amount,
}: {
  quantity: number;
  priceCents: number | null;
  amount: number;
}): {
  remainingQuantity: number;
  /** True when nothing is left: the item should become used / wasted. */
  finished: boolean;
  remainingPriceCents: number | null;
  takenPriceCents: number | null;
} {
  if (!isValidAmount(amount, quantity)) {
    throw new Error(`Invalid amount ${amount}: must be more than 0 and at most ${quantity}`);
  }
  const remainingQuantity = Math.max(0, roundQuantity(quantity - amount));
  const finished = remainingQuantity === 0;
  if (priceCents === null) {
    return { remainingQuantity, finished, remainingPriceCents: null, takenPriceCents: null };
  }
  const remainingPriceCents = finished
    ? 0
    : Math.round((priceCents * remainingQuantity) / quantity);
  return {
    remainingQuantity,
    finished,
    remainingPriceCents,
    takenPriceCents: priceCents - remainingPriceCents,
  };
}

/**
 * Estimated value of wasted food, in cents. Uses the item's own price if known
 * (scaled by the share wasted), otherwise the category's average price for one
 * item, scaled the same way. Null only when neither is known: an unknown value,
 * never a made-up $0.
 */
export function estimateWasteCents({
  quantity,
  amount,
  priceCents,
  categoryAvgPriceCents,
}: {
  quantity: number;
  amount: number;
  priceCents: number | null;
  categoryAvgPriceCents: number | null;
}): number | null {
  const base = priceCents ?? categoryAvgPriceCents;
  if (base === null) return null;
  return takeAmount({ quantity, priceCents: base, amount }).takenPriceCents;
}

/** The item fields an undo restores. */
export type UndoSnapshot = {
  quantity: number;
  status: ItemStatus;
  location: Location;
  expiryDate: CalendarDate;
  expirySource: ExpirySource;
  priceCents: number | null;
  /** Optional: tokens made before this field existed don't have it. */
  predictedDays?: number | null;
};

/** Captures the fields an action may change, before the action changes them. */
export function undoSnapshot(item: UndoSnapshot): UndoSnapshot {
  return {
    quantity: item.quantity,
    status: item.status,
    location: item.location,
    expiryDate: item.expiryDate,
    expirySource: item.expirySource,
    priceCents: item.priceCents,
    predictedDays: item.predictedDays ?? null,
  };
}

/**
 * The item_events snapshot columns for an event about `item`. `quantity` and
 * `priceCents` default to the item's, but can be overridden with the amount
 * the event is about (e.g. how much was wasted and what it was worth). The
 * dates and predicted days are what adaptive expiry learns from
 * (src/lib/adaptive-expiry.ts).
 */
export function eventSnapshot<Unit extends string>(
  item: {
    name: string;
    categorySlug: string;
    quantity: number;
    unit: Unit;
    location: Location;
    priceCents: number | null;
    purchaseDate: CalendarDate;
    expiryDate: CalendarDate;
    expirySource: ExpirySource;
    predictedDays: number | null;
  },
  overrides: { quantity?: number; priceCents?: number | null } = {},
) {
  return {
    itemName: item.name,
    categorySlug: item.categorySlug,
    quantity: overrides.quantity ?? item.quantity,
    unit: item.unit,
    location: item.location,
    priceCents: overrides.priceCents !== undefined ? overrides.priceCents : item.priceCents,
    purchaseDate: item.purchaseDate,
    expiryDate: item.expiryDate,
    expirySource: item.expirySource,
    predictedDays: item.predictedDays,
  };
}
