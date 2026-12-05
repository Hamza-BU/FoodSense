import { describe, expect, it } from "vitest";

import {
  estimateWasteCents,
  eventSnapshot,
  isValidAmount,
  roundQuantity,
  takeAmount,
  undoSnapshot,
  type UndoSnapshot,
} from "./item-math";

describe("isValidAmount", () => {
  it("accepts more than 0 and up to the whole quantity", () => {
    expect(isValidAmount(0.5, 2)).toBe(true);
    expect(isValidAmount(2, 2)).toBe(true);
  });

  it("rejects 0, negatives, more than there is, and non-numbers", () => {
    expect(isValidAmount(0, 2)).toBe(false);
    expect(isValidAmount(-1, 2)).toBe(false);
    expect(isValidAmount(2.001, 2)).toBe(false);
    expect(isValidAmount(Number.NaN, 2)).toBe(false);
    expect(isValidAmount(Number.POSITIVE_INFINITY, 2)).toBe(false);
  });
});

describe("takeAmount (used some / wasted some)", () => {
  it("reduces the quantity", () => {
    expect(takeAmount({ quantity: 6, priceCents: null, amount: 2 })).toEqual({
      remainingQuantity: 4,
      finished: false,
      remainingPriceCents: null,
      takenPriceCents: null,
    });
  });

  it("finishes the item when everything is taken", () => {
    const result = takeAmount({ quantity: 500, priceCents: 300, amount: 500 });
    expect(result.finished).toBe(true);
    expect(result.remainingQuantity).toBe(0);
    expect(result.remainingPriceCents).toBe(0);
    expect(result.takenPriceCents).toBe(300);
  });

  it("avoids floating-point leftovers", () => {
    expect(0.3 - 0.1).not.toBe(0.2);
    expect(takeAmount({ quantity: 0.3, priceCents: null, amount: 0.1 }).remainingQuantity).toBe(
      0.2,
    );
    expect(takeAmount({ quantity: 1.1, priceCents: null, amount: 1.1 }).finished).toBe(true);
    expect(roundQuantity(1.0005)).toBe(1.001);
  });

  it("splits the price so the parts add up to the whole", () => {
    // $3.99 for 3 items, use 1: 133 used, 266 left (not 133 + 133 + 133 = 399 off by one).
    const result = takeAmount({ quantity: 3, priceCents: 399, amount: 1 });
    expect(result.remainingPriceCents).toBe(266);
    expect(result.takenPriceCents).toBe(133);
    expect((result.remainingPriceCents ?? 0) + (result.takenPriceCents ?? 0)).toBe(399);
  });

  it("keeps price per unit across repeated partial uses", () => {
    // 4 yogurts for $4: use 1, then 1 more → $2 left for the last 2.
    const first = takeAmount({ quantity: 4, priceCents: 400, amount: 1 });
    const second = takeAmount({
      quantity: first.remainingQuantity,
      priceCents: first.remainingPriceCents,
      amount: 1,
    });
    expect(second.remainingQuantity).toBe(2);
    expect(second.remainingPriceCents).toBe(200);
  });

  it("throws on an invalid amount", () => {
    expect(() => takeAmount({ quantity: 2, priceCents: 100, amount: 3 })).toThrow();
    expect(() => takeAmount({ quantity: 2, priceCents: 100, amount: 0 })).toThrow();
  });
});

describe("estimateWasteCents", () => {
  it("uses the item's price, scaled by the share wasted", () => {
    expect(
      estimateWasteCents({ quantity: 4, amount: 1, priceCents: 400, categoryAvgPriceCents: 999 }),
    ).toBe(100);
    expect(
      estimateWasteCents({ quantity: 4, amount: 4, priceCents: 400, categoryAvgPriceCents: 999 }),
    ).toBe(400);
  });

  it("falls back to the category's average price, scaled the same way", () => {
    expect(
      estimateWasteCents({ quantity: 2, amount: 1, priceCents: null, categoryAvgPriceCents: 900 }),
    ).toBe(450);
    expect(
      estimateWasteCents({
        quantity: 500,
        amount: 500,
        priceCents: null,
        categoryAvgPriceCents: 350,
      }),
    ).toBe(350);
  });

  it("uses the price of what's left after earlier partial uses", () => {
    // 4 for $4, 2 used (price scaled down to $2), the other 2 wasted → $2.
    expect(
      estimateWasteCents({ quantity: 2, amount: 2, priceCents: 200, categoryAvgPriceCents: 999 }),
    ).toBe(200);
  });

  it("with no item price, scales the category average by the amount wasted", () => {
    // 500 g of chicken with no price entered, 200 g wasted: 2/5 of the $9 average.
    expect(
      estimateWasteCents({
        quantity: 500,
        amount: 200,
        priceCents: null,
        categoryAvgPriceCents: 900,
      }),
    ).toBe(360);
    // All of a single item with no price: the full category average.
    expect(
      estimateWasteCents({ quantity: 1, amount: 1, priceCents: null, categoryAvgPriceCents: 350 }),
    ).toBe(350);
  });

  it("is null only when there's no item price and no category average", () => {
    expect(
      estimateWasteCents({ quantity: 2, amount: 1, priceCents: null, categoryAvgPriceCents: null }),
    ).toBeNull();
    // An item price still works without a category average.
    expect(
      estimateWasteCents({ quantity: 2, amount: 1, priceCents: 300, categoryAvgPriceCents: null }),
    ).toBe(150);
  });

  it("rounds to whole cents", () => {
    expect(
      estimateWasteCents({ quantity: 3, amount: 1, priceCents: 100, categoryAvgPriceCents: 0 }),
    ).toBe(33);
  });
});

describe("undoSnapshot / eventSnapshot", () => {
  const item = {
    id: "x",
    name: "Yogurt",
    categorySlug: "dairy",
    quantity: 4,
    unit: "item" as const,
    location: "fridge" as const,
    status: "active" as const,
    purchaseDate: "2026-12-01",
    expiryDate: "2026-12-07",
    expirySource: "predicted" as const,
    predictedDays: 6,
    priceCents: 400,
    ownerId: null,
  };

  it("captures exactly the fields an action can change", () => {
    const snapshot = undoSnapshot(item);
    expect(snapshot).toEqual<UndoSnapshot>({
      quantity: 4,
      status: "active",
      location: "fridge",
      expiryDate: "2026-12-07",
      expirySource: "predicted",
      priceCents: 400,
      predictedDays: 6,
    });
    // A copy: later changes to the item don't leak into the snapshot.
    expect(snapshot).not.toBe(item);
  });

  it("restoring the snapshot after a partial use gives back the original values", () => {
    const before = undoSnapshot(item);
    const taken = takeAmount({ quantity: item.quantity, priceCents: item.priceCents, amount: 1 });
    const after = { ...item, quantity: taken.remainingQuantity, priceCents: taken.remainingPriceCents };
    expect(after.quantity).toBe(3);
    expect({ ...after, ...before }).toEqual(item);
  });

  it("snapshots the item for an event, with optional amount and price", () => {
    expect(eventSnapshot(item)).toEqual({
      itemName: "Yogurt",
      categorySlug: "dairy",
      quantity: 4,
      unit: "item",
      location: "fridge",
      priceCents: 400,
      purchaseDate: "2026-12-01",
      expiryDate: "2026-12-07",
      expirySource: "predicted",
      predictedDays: 6,
    });
    expect(eventSnapshot(item, { quantity: 1, priceCents: 100 })).toMatchObject({
      quantity: 1,
      priceCents: 100,
    });
    // An explicit null price is kept (unknown value), not replaced by the item's.
    expect(eventSnapshot(item, { priceCents: null }).priceCents).toBeNull();
  });
});
