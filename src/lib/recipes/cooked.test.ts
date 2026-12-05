import { describe, expect, it } from "vitest";

import { buildCookedUpdates, cookedMessage, cookedPayloadSchema, type CookedItem } from "./cooked";

const MILK = "11111111-1111-4111-8111-111111111111";
const EGGS = "22222222-2222-4222-8222-222222222222";
const RICE = "33333333-3333-4333-8333-333333333333";

const items: CookedItem[] = [
  { id: MILK, name: "Milk", version: 3, quantity: 1, unit: "l", status: "active" },
  { id: EGGS, name: "Eggs", version: 1, quantity: 12, unit: "item", status: "active" },
  { id: RICE, name: "Rice", version: 7, quantity: 2, unit: "kg", status: "used" },
];

describe("buildCookedUpdates", () => {
  it("turns 'used all' and 'used some' selections into updates", () => {
    expect(
      buildCookedUpdates(
        [
          { itemId: MILK, version: 3, mode: "all" },
          { itemId: EGGS, version: 1, mode: "some", amount: 3 },
        ],
        items,
      ),
    ).toEqual({
      ok: true,
      updates: [
        { itemId: MILK, version: 3, amount: null },
        { itemId: EGGS, version: 1, amount: 3 },
      ],
    });
  });

  it("allows 'some' up to the whole amount, rounded like the item actions", () => {
    const plan = buildCookedUpdates([{ itemId: EGGS, version: 1, mode: "some", amount: 12 }], items);
    expect(plan).toEqual({ ok: true, updates: [{ itemId: EGGS, version: 1, amount: 12 }] });
    const rounded = buildCookedUpdates([{ itemId: MILK, version: 3, mode: "some", amount: 0.33333 }], items);
    expect(rounded.ok && rounded.updates[0].amount).toBe(0.333);
  });

  it("names the item someone else changed, and applies nothing", () => {
    const plan = buildCookedUpdates(
      [
        { itemId: MILK, version: 3, mode: "all" },
        { itemId: EGGS, version: 0 + 2, mode: "all" },
      ],
      items,
    );
    expect(plan).toEqual({
      ok: false,
      conflict: true,
      error: "Someone else just changed Eggs. Nothing was marked as used; check it and try again.",
    });
  });

  it("rejects used-up, missing or repeated items, and bad amounts", () => {
    expect(buildCookedUpdates([{ itemId: RICE, version: 7, mode: "all" }], items)).toMatchObject({
      ok: false,
      error: "Rice has already been used or wasted.",
    });
    expect(
      buildCookedUpdates([{ itemId: "44444444-4444-4444-8444-444444444444", version: 1, mode: "all" }], items),
    ).toMatchObject({ ok: false, conflict: true });
    expect(
      buildCookedUpdates(
        [
          { itemId: MILK, version: 3, mode: "all" },
          { itemId: MILK, version: 3, mode: "all" },
        ],
        items,
      ),
    ).toMatchObject({ ok: false, error: "The same item was chosen twice." });
    expect(buildCookedUpdates([{ itemId: EGGS, version: 1, mode: "some", amount: 13 }], items)).toMatchObject({
      ok: false,
      error: "For Eggs, enter an amount up to 12 item.",
    });
    expect(buildCookedUpdates([{ itemId: EGGS, version: 1, mode: "some" }], items)).toMatchObject({ ok: false });
  });
});

describe("cooked payload and message", () => {
  it("validates the payload", () => {
    expect(cookedPayloadSchema.safeParse({ selections: [] }).success).toBe(false);
    expect(cookedPayloadSchema.safeParse({ selections: [{ itemId: "x", version: 1, mode: "all" }] }).success).toBe(false);
    expect(
      cookedPayloadSchema.safeParse({ selections: [{ itemId: MILK, version: 1, mode: "some", amount: -1 }] }).success,
    ).toBe(false);
    expect(cookedPayloadSchema.safeParse({ selections: [{ itemId: MILK, version: 1, mode: "all" }] }).success).toBe(true);
  });

  it("words the toast", () => {
    expect(cookedMessage(3)).toBe("Nice! Marked 3 items as used");
    expect(cookedMessage(1)).toBe("Nice! Marked 1 item as used");
  });
});
