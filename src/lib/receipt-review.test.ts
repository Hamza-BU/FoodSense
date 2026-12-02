import { describe, expect, it } from "vitest";

import {
  confirmMessage,
  draftLineErrors,
  includedByDefault,
  isAlreadyExpired,
  measureAccuracy,
  parseConfirmPayload,
  parsePriceInput,
  parseQuantityInput,
  predictLineExpiry,
  priceInputValue,
  type AccuracyLine,
} from "./receipt-review";

const TODAY = "2026-12-01";
const RECEIPT = "6f9d7c0e-2b1a-4c3d-9e8f-0a1b2c3d4e5f";
const LINE_A = "11111111-1111-4111-8111-111111111111";
const LINE_B = "22222222-2222-4222-8222-222222222222";

function line(overrides: Record<string, unknown> = {}) {
  return {
    lineId: LINE_A,
    name: "Milk",
    categorySlug: "dairy",
    quantity: 1,
    unit: "item",
    location: "fridge",
    priceCents: 348,
    ...overrides,
  };
}

function payload(overrides: Record<string, unknown> = {}) {
  return { receiptId: RECEIPT, storeName: "ALDI", purchaseDate: "2026-11-30", lines: [line()], ...overrides };
}

describe("parseConfirmPayload", () => {
  it("accepts a valid payload and trims values", () => {
    const result = parseConfirmPayload(
      payload({ storeName: "  ALDI ", lines: [line({ name: "  Milk ", quantity: 0.6504 })] }),
      TODAY,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.storeName).toBe("ALDI");
    expect(result.data.lines[0]).toMatchObject({ name: "Milk", quantity: 0.65 });
  });

  it("turns an empty store name into null", () => {
    const result = parseConfirmPayload(payload({ storeName: "   " }), TODAY);
    expect(result.ok && result.data.storeName).toBeNull();
  });

  it("allows the purchase date one day ahead of UTC, not more", () => {
    expect(parseConfirmPayload(payload({ purchaseDate: "2026-12-02" }), TODAY).ok).toBe(true);
    expect(parseConfirmPayload(payload({ purchaseDate: "2026-12-03" }), TODAY)).toEqual({
      ok: false,
      error: "The purchase date can't be in the future.",
    });
    expect(parseConfirmPayload(payload({ purchaseDate: "2026-02-30" }), TODAY).ok).toBe(false);
  });

  it("rejects no lines, duplicate lines and bad line values", () => {
    expect(parseConfirmPayload(payload({ lines: [] }), TODAY)).toEqual({
      ok: false,
      error: "Choose at least one item to add.",
    });
    expect(parseConfirmPayload(payload({ lines: [line(), line()] }), TODAY).ok).toBe(false);
    expect(parseConfirmPayload(payload({ lines: [line(), line({ lineId: LINE_B })] }), TODAY).ok).toBe(true);
    for (const bad of [
      { name: "  " },
      { categorySlug: "" },
      { quantity: 0 },
      { quantity: -1 },
      { unit: "dozen" },
      { location: "garage" },
      { priceCents: -100 },
      { priceCents: 1.5 },
      { lineId: "not-a-uuid" },
    ]) {
      expect(parseConfirmPayload(payload({ lines: [line(bad)] }), TODAY).ok, JSON.stringify(bad)).toBe(false);
    }
  });

  it("accepts a missing price", () => {
    expect(parseConfirmPayload(payload({ lines: [line({ priceCents: null })] }), TODAY).ok).toBe(true);
  });

  it("rejects payloads that aren't objects or have the wrong receipt id", () => {
    expect(parseConfirmPayload(null, TODAY).ok).toBe(false);
    expect(parseConfirmPayload(payload({ receiptId: "x" }), TODAY).ok).toBe(false);
  });
});

describe("review inputs", () => {
  it("parses quantities", () => {
    expect(parseQuantityInput("2")).toBe(2);
    expect(parseQuantityInput(" 0.65 ")).toBe(0.65);
    expect(parseQuantityInput("0")).toBeNull();
    expect(parseQuantityInput("1,5")).toBeNull();
    expect(parseQuantityInput("")).toBeNull();
  });

  it("parses prices into cents without rounding errors", () => {
    expect(parsePriceInput("3.49")).toBe(349);
    expect(parsePriceInput("$0.1")).toBe(10);
    expect(parsePriceInput("4.35")).toBe(435);
    expect(parsePriceInput("")).toBeNull();
    expect(parsePriceInput("abc")).toBeUndefined();
    expect(parsePriceInput("-1")).toBeUndefined();
  });

  it("shows prices for the input, hiding negative ones", () => {
    expect(priceInputValue(36)).toBe("0.36");
    expect(priceInputValue(null)).toBe("");
    expect(priceInputValue(-100)).toBe("");
  });

  it("lists what's missing on a line", () => {
    expect(draftLineErrors({ name: "Milk", categorySlug: "dairy", quantity: "1", price: "" })).toEqual({});
    expect(Object.keys(draftLineErrors({ name: " ", categorySlug: "", quantity: "0", price: "x" })).sort()).toEqual([
      "categorySlug",
      "name",
      "price",
      "quantity",
    ]);
  });

  it("words the success toast", () => {
    expect(confirmMessage(12, "ALDI")).toBe("Added 12 items from ALDI");
    expect(confirmMessage(1, null)).toBe("Added 1 item from your receipt");
  });
});

describe("measureAccuracy", () => {
  const food = (name: string, categorySlug = "dairy") => ({ isFood: true, name, categorySlug });

  function acc(overrides: Partial<AccuracyLine> = {}): AccuracyLine {
    return {
      ai: food("Milk"),
      shown: food("Milk"),
      appliedCorrection: false,
      final: { name: "Milk", categorySlug: "dairy" },
      ...overrides,
    };
  }

  it("counts kept lines; a changed name, category or untick is a miss", () => {
    const result = measureAccuracy([
      acc(),
      acc({ final: { name: "milk ", categorySlug: "dairy" } }), // same name, kept
      acc({ final: { name: "Oat milk", categorySlug: "dairy" } }), // renamed
      acc({ final: { name: "Milk", categorySlug: "drinks" } }), // recategorized
      acc({ final: null }), // unticked
    ]);
    expect(result.ai).toEqual({ kept: 2, total: 5, rate: 0.4 });
    expect(result.onScreen).toEqual({ kept: 2, total: 5, rate: 0.4 });
  });

  it("only counts the food lines the AI found", () => {
    const result = measureAccuracy([
      acc(),
      // Non-food the user left out, and non-food the user ticked in.
      acc({ ai: { isFood: false, name: "Bag", categorySlug: null }, shown: { isFood: false, name: "Bag", categorySlug: null }, final: null }),
      acc({ ai: { isFood: false, name: null, categorySlug: null }, shown: { isFood: false, name: null, categorySlug: null }, final: { name: "Gum", categorySlug: "snacks" } }),
    ]);
    expect(result.ai).toEqual({ kept: 1, total: 1, rate: 1 });
  });

  it("measures remembered lines against the AI's own answer, so corrections can't inflate it", () => {
    // The AI said "Great Value milk" / drinks; a saved correction showed
    // "2% milk" / dairy, and the user kept it.
    const remembered = acc({
      ai: food("Great Value milk", "drinks"),
      shown: food("2% milk"),
      appliedCorrection: true,
      final: { name: "2% milk", categorySlug: "dairy" },
    });
    const result = measureAccuracy([acc(), remembered]);
    expect(result.ai).toEqual({ kept: 1, total: 2, rate: 0.5 }); // the AI got it wrong
    expect(result.remembered).toEqual({ kept: 1, total: 1, rate: 1 }); // the memory was right
    expect(result.onScreen).toEqual({ kept: 2, total: 2, rate: 1 }); // nothing to fix on screen
  });

  it("is null when there's nothing to measure", () => {
    expect(measureAccuracy([]).ai).toEqual({ kept: 0, total: 0, rate: null });
  });
});

describe("old receipts: expired lines", () => {
  const fruitRules = { fridge: 5, freezer: 240, pantry: 3 };

  it("predicts a line's expiry with the shared rules", () => {
    expect(
      predictLineExpiry({ categorySlug: "fruit", location: "fridge", purchaseDate: "2026-11-05", rules: fruitRules }),
    ).toBe("2026-11-10");
    expect(
      predictLineExpiry({ categorySlug: "", location: "fridge", purchaseDate: "2026-11-05", rules: undefined }),
    ).toBeNull();
    expect(
      predictLineExpiry({ categorySlug: "fruit", location: "fridge", purchaseDate: "", rules: fruitRules }),
    ).toBeNull();
  });

  it("calls a line expired only once its expiry is before today", () => {
    expect(isAlreadyExpired("2026-11-10", "2026-12-02")).toBe(true);
    expect(isAlreadyExpired("2026-12-02", "2026-12-02")).toBe(false); // expires today: still good
    expect(isAlreadyExpired(null, "2026-12-02")).toBe(false);
    expect(isAlreadyExpired("2026-11-10", null)).toBe(false); // today not known yet
  });

  it("starts food unchecked when it would already be expired, non-food always unchecked", () => {
    expect(includedByDefault(true, "2026-11-10", "2026-12-02")).toBe(false);
    expect(includedByDefault(true, "2026-12-04", "2026-12-02")).toBe(true);
    expect(includedByDefault(true, null, "2026-12-02")).toBe(true); // no category yet
    expect(includedByDefault(false, "2026-12-04", "2026-12-02")).toBe(false);
  });

  it("accepts the expired line ids in the payload (default none)", () => {
    const withIds = parseConfirmPayload(payload({ expiredLineIds: [LINE_B] }), TODAY);
    expect(withIds.ok && withIds.data.expiredLineIds).toEqual([LINE_B]);
    const without = parseConfirmPayload(payload(), TODAY);
    expect(without.ok && without.data.expiredLineIds).toEqual([]);
    expect(parseConfirmPayload(payload({ expiredLineIds: ["x"] }), TODAY).ok).toBe(false);
  });

  it("leaves lines unchecked for being expired out of the accuracy", () => {
    const food = { isFood: true, name: "Bananas", categorySlug: "fruit" };
    const result = measureAccuracy([
      { ai: food, shown: food, appliedCorrection: false, final: { name: "Bananas", categorySlug: "fruit" } },
      { ai: food, shown: food, appliedCorrection: false, final: null, leftOutAsExpired: true },
      { ai: food, shown: food, appliedCorrection: false, final: null }, // unticked for another reason
    ]);
    expect(result.ai).toEqual({ kept: 1, total: 2, rate: 0.5 });
  });
});
