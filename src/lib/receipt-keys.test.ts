import { describe, expect, it } from "vitest";

import { normalizeRawKey, normalizeStoreKey } from "./receipt-keys";

describe("normalizeRawKey", () => {
  it("matches the same line with different spacing, prices and tax flags", () => {
    const a = normalizeRawKey("GV 2% MLK GAL  3.48");
    expect(a).toBe("GV 2% MLK GAL");
    expect(normalizeRawKey("GV 2% MLK GAL 3.48 F")).toBe(a);
    expect(normalizeRawKey("gv 2% mlk gal $3.79 N")).toBe(a);
    expect(normalizeRawKey("GV 2% MLK GAL")).toBe(a);
  });

  it("strips leading and trailing item codes", () => {
    expect(normalizeRawKey("262747 Bananas LRW 0.36 FB")).toBe("BANANAS LRW");
    expect(normalizeRawKey("ORGANIC SPINACH 4011 3.49")).toBe("ORGANIC SPINACH");
    expect(normalizeRawKey("007874235187 GV LG EGGS 18CT 3.92 X")).toBe("GV LG EGGS 18CT");
  });

  it("strips multi-buy quantities", () => {
    expect(normalizeRawKey("2 @ 1.99 YOGURT 3.98")).toBe("YOGURT");
    expect(normalizeRawKey("YOGURT 2 @ 1.99 3.98")).toBe("YOGURT");
    expect(normalizeRawKey("3 X 0.99 LIMES 2.97")).toBe("LIMES");
  });

  it("strips discounts and punctuation, but keeps % and &", () => {
    expect(normalizeRawKey("M&M's PEANUT 1.00-")).toBe("M&M S PEANUT");
    expect(normalizeRawKey("CHEDDAR, SHARP (8OZ) 2.99")).toBe("CHEDDAR SHARP 8OZ");
  });

  it("keeps package sizes that are part of the name", () => {
    expect(normalizeRawKey("FLOUR 5LB 1.85")).toBe("FLOUR 5LB");
    expect(normalizeRawKey("MILK 1 GAL 3.49")).toBe("MILK 1 GAL");
  });

  it("ignores the weight lines merged into a product", () => {
    const merged = "262747 Bananas LRW 0.36 FB | (G) 0.66lb - (T) 0.01lb | (N) 0.65 lb x 0.55/lb";
    expect(normalizeRawKey(merged)).toBe("BANANAS LRW");
    // Another day, another weight: same key.
    expect(
      normalizeRawKey("262747 Bananas LRW 0.52 FB | (N) 0.95 lb x 0.55/lb"),
    ).toBe("BANANAS LRW");
    // Weight printed before the product.
    expect(normalizeRawKey("2.13 LB @ 1.99 /LB | WT GRAPES 4.24")).toBe("WT GRAPES");
  });

  it("returns an empty key for lines with nothing to match on", () => {
    expect(normalizeRawKey("3.48")).toBe("");
    expect(normalizeRawKey("  ")).toBe("");
  });
});

describe("normalizeStoreKey", () => {
  it("drops store numbers, punctuation and generic words", () => {
    expect(normalizeStoreKey("Walmart Supercenter #1234")).toBe("WALMART");
    expect(normalizeStoreKey("WALMART")).toBe("WALMART");
    expect(normalizeStoreKey("Trader Joe's")).toBe("TRADER JOES");
    expect(normalizeStoreKey("TRADER JOE’S #552")).toBe("TRADER JOES");
    expect(normalizeStoreKey("Whole Foods Market")).toBe("WHOLE FOODS");
    expect(normalizeStoreKey("ALDI Inc.")).toBe("ALDI");
  });

  it("is empty when there's no store", () => {
    expect(normalizeStoreKey(null)).toBe("");
    expect(normalizeStoreKey("   ")).toBe("");
  });
});
