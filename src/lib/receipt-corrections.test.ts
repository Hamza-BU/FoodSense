import { describe, expect, it } from "vitest";

import type { ParsedReceiptLine } from "@/lib/receipt-ai/types";

import {
  applyCorrections,
  correctionHints,
  findCorrection,
  planCorrections,
  sameName,
  type ConfirmedLineForCorrections,
  type Correction,
} from "./receipt-corrections";

const SLUGS = new Set(["dairy", "produce", "snacks", "drinks"]);

function parsed(overrides: Partial<ParsedReceiptLine> = {}): ParsedReceiptLine {
  return {
    position: 0,
    rawText: "GV 2% MLK GAL 3.48 F",
    name: "Great Value milk",
    categorySlug: "drinks",
    quantity: 1,
    unit: "item",
    priceCents: 348,
    isFood: true,
    confidence: 0.9,
    ...overrides,
  };
}

function correction(overrides: Partial<Correction> = {}): Correction {
  return {
    id: "c1",
    storeKey: "WALMART",
    rawKey: "GV 2% MLK GAL",
    name: "2% milk",
    categorySlug: "dairy",
    unit: null,
    location: null,
    ...overrides,
  };
}

describe("findCorrection", () => {
  it("prefers this store's correction, then one saved without a store", () => {
    const store = correction({ id: "store" });
    const any = correction({ id: "any", storeKey: "" });
    expect(findCorrection([any, store], "WALMART", "GV 2% MLK GAL")?.id).toBe("store");
    expect(findCorrection([any, store], "ALDI", "GV 2% MLK GAL")?.id).toBe("any");
    expect(findCorrection([store], "ALDI", "GV 2% MLK GAL")).toBeUndefined();
    expect(findCorrection([any], "WALMART", "")).toBeUndefined();
  });
});

describe("applyCorrections", () => {
  it("fills a matching line (even with another price) and keeps the AI's answer", () => {
    const { lines, usedIds } = applyCorrections(
      [parsed({ rawText: "GV 2% MLK GAL  3.79" })],
      "Walmart Supercenter #1234",
      [correction()],
      SLUGS,
    );
    expect(usedIds).toEqual(["c1"]);
    expect(lines[0]).toMatchObject({
      name: "2% milk",
      categorySlug: "dairy",
      isFood: true,
      appliedCorrection: true,
      ai: { name: "Great Value milk", categorySlug: "drinks", quantity: 1, isFood: true },
    });
  });

  it("leaves other lines alone", () => {
    const { lines, usedIds } = applyCorrections(
      [parsed({ rawText: "BREAD WHT 2.49", name: "White bread", categorySlug: null })],
      "Walmart",
      [correction()],
      SLUGS,
    );
    expect(usedIds).toEqual([]);
    expect(lines[0]).toMatchObject({ name: "White bread", appliedCorrection: false });
    expect(lines[0].ai.name).toBe("White bread");
  });

  it("turns a line the AI called non-food into food when the correction has a category", () => {
    const { lines } = applyCorrections(
      [parsed({ rawText: "KS TRAIL MIX 9.99", isFood: false, categorySlug: null, name: null })],
      "Costco",
      [correction({ storeKey: "COSTCO", rawKey: "KS TRAIL MIX", name: "Trail mix", categorySlug: "snacks" })],
      SLUGS,
    );
    expect(lines[0]).toMatchObject({ isFood: true, categorySlug: "snacks", name: "Trail mix" });
    expect(lines[0].ai.isFood).toBe(false);
  });

  it("applies a remembered unit only between count units", () => {
    const pack = correction({ unit: "pack" });
    expect(applyCorrections([parsed()], "Walmart", [pack], SLUGS).lines[0].unit).toBe("pack");
    // A weight read from this receipt wins over the remembered unit.
    const weighed = parsed({ quantity: 0.65, unit: "lb" });
    expect(applyCorrections([weighed], "Walmart", [pack], SLUGS).lines[0].unit).toBe("lb");
    expect(
      applyCorrections([parsed()], "Walmart", [correction({ unit: "kg" })], SLUGS).lines[0].unit,
    ).toBe("item");
  });

  it("ignores a category that no longer exists", () => {
    const { lines } = applyCorrections(
      [parsed()],
      "Walmart",
      [correction({ categorySlug: "gone" })],
      SLUGS,
    );
    expect(lines[0]).toMatchObject({ name: "2% milk", categorySlug: "drinks" });
  });

  it("counts each correction once, however many lines it fills", () => {
    const { usedIds } = applyCorrections(
      [parsed({ position: 0 }), parsed({ position: 1, rawText: "GV 2% MLK GAL 3.48" })],
      "Walmart",
      [correction()],
      SLUGS,
    );
    expect(usedIds).toEqual(["c1"]);
  });
});

describe("planCorrections", () => {
  function confirmed(overrides: Partial<ConfirmedLineForCorrections> = {}): ConfirmedLineForCorrections {
    return {
      rawText: "GV 2% MLK GAL 3.48 F",
      ai: { name: "Great Value milk", categorySlug: "drinks" },
      appliedCorrection: false,
      shownUnit: "item",
      final: { name: "Great Value milk", categorySlug: "drinks", unit: "item", location: "fridge", defaultLocation: "fridge" },
      ...overrides,
    };
  }

  it("saves nothing when the user kept the AI's answer (case and spacing ignored)", () => {
    const plan = planCorrections(
      [confirmed({ final: { name: "great value  MILK", categorySlug: "drinks", unit: "item", location: "fridge", defaultLocation: "fridge" } })],
      "Walmart",
    );
    expect(plan).toEqual({ upserts: [], remove: [] });
  });

  it("saves a changed name or category under the store and line keys", () => {
    const plan = planCorrections(
      [
        confirmed({ final: { name: "2% milk", categorySlug: "dairy", unit: "item", location: "fridge", defaultLocation: "fridge" } }),
        confirmed({
          rawText: "BANANAS 0.36",
          ai: { name: "Bananas", categorySlug: "snacks" },
          final: { name: "Bananas", categorySlug: "produce", unit: "item", location: "fridge", defaultLocation: "fridge" },
        }),
      ],
      "Walmart #12",
    );
    expect(plan.upserts).toEqual([
      { storeKey: "WALMART", rawKey: "GV 2% MLK GAL", name: "2% milk", categorySlug: "dairy", unit: null, location: null },
      { storeKey: "WALMART", rawKey: "BANANAS", name: "Bananas", categorySlug: "produce", unit: null, location: null },
    ]);
  });

  it("saves a unit only when the user changed it to a count unit", () => {
    const [packed] = planCorrections(
      [confirmed({ final: { name: "Yogurt cups", categorySlug: "dairy", unit: "pack", location: "fridge", defaultLocation: "fridge" } })],
      "Walmart",
    ).upserts;
    expect(packed.unit).toBe("pack");
    const [weighed] = planCorrections(
      [confirmed({ final: { name: "Cheddar", categorySlug: "dairy", unit: "lb", location: "fridge", defaultLocation: "fridge" } })],
      "Walmart",
    ).upserts;
    expect(weighed.unit).toBeNull();
  });

  it("learns nothing from left-out lines or lines with no usable text", () => {
    const plan = planCorrections(
      [confirmed({ final: null }), confirmed({ rawText: "3.48", final: { name: "X", categorySlug: "dairy", unit: "item", location: "fridge", defaultLocation: "fridge" } })],
      "Walmart",
    );
    expect(plan).toEqual({ upserts: [], remove: [] });
  });

  it("removes a remembered correction the user undid (back to the AI's answer)", () => {
    const plan = planCorrections([confirmed({ appliedCorrection: true })], "Walmart");
    expect(plan).toEqual({ upserts: [], remove: [{ storeKey: "WALMART", rawKey: "GV 2% MLK GAL" }] });
  });

  it("refreshes a remembered correction the user kept", () => {
    const plan = planCorrections(
      [confirmed({ appliedCorrection: true, final: { name: "2% milk", categorySlug: "dairy", unit: "item", location: "fridge", defaultLocation: "fridge" } })],
      null,
    );
    expect(plan.upserts).toEqual([
      { storeKey: "", rawKey: "GV 2% MLK GAL", name: "2% milk", categorySlug: "dairy", unit: null, location: null },
    ]);
    expect(plan.remove).toEqual([]);
  });

  it("keeps one upsert per line key (the last one wins)", () => {
    const plan = planCorrections(
      [
        confirmed({ final: { name: "Milk A", categorySlug: "dairy", unit: "item", location: "fridge", defaultLocation: "fridge" } }),
        confirmed({ rawText: "GV 2% MLK GAL 3.79", final: { name: "Milk B", categorySlug: "dairy", unit: "item", location: "fridge", defaultLocation: "fridge" } }),
      ],
      "Walmart",
    );
    expect(plan.upserts).toHaveLength(1);
    expect(plan.upserts[0].name).toBe("Milk B");
  });
});

describe("sameName and correctionHints", () => {
  it("compares names loosely", () => {
    expect(sameName(" Milk ", "milk")).toBe(true);
    expect(sameName(null, "")).toBe(true);
    expect(sameName(null, "Milk")).toBe(false);
  });

  it("caps hints and keeps their store", () => {
    const many = Array.from({ length: 30 }, (_, i) => correction({ rawKey: `ITEM ${i}` }));
    const hints = correctionHints(many);
    expect(hints).toHaveLength(20);
    expect(hints[0]).toEqual({ store: "WALMART", text: "ITEM 0", name: "2% milk", categorySlug: "dairy" });
  });
});

describe("remembering where things are kept", () => {
  const bananas = {
    rawText: "BANANAS | 0.84 lb @ $0.59 /lb",
    ai: { name: "Bananas", categorySlug: "fruit" },
    appliedCorrection: false,
    shownUnit: "lb" as const,
  };
  const kept = (location: "fridge" | "freezer" | "pantry") => ({
    name: "Bananas",
    categorySlug: "fruit",
    unit: "lb" as const,
    location,
    defaultLocation: "fridge" as const,
  });

  it("saves a location change alone (name and category unchanged): bananas in the pantry", () => {
    const plan = planCorrections([{ ...bananas, final: kept("pantry") }], "Jewel Osco");
    expect(plan.upserts).toEqual([
      {
        storeKey: "JEWEL OSCO",
        rawKey: "BANANAS",
        name: "Bananas",
        categorySlug: "fruit",
        unit: null,
        location: "pantry",
      },
    ]);
  });

  it("saves nothing when it's kept in the category's usual place", () => {
    expect(planCorrections([{ ...bananas, final: kept("fridge") }], "Jewel Osco").upserts).toEqual([]);
  });

  it("removes a remembered location the user moved back to the usual place", () => {
    const plan = planCorrections(
      [{ ...bananas, appliedCorrection: true, final: kept("fridge") }],
      "Jewel Osco",
    );
    expect(plan.remove).toEqual([{ storeKey: "JEWEL OSCO", rawKey: "BANANAS" }]);
  });

  it("applies a remembered location to the next receipt", () => {
    const { lines } = applyCorrections(
      [parsed({ rawText: "BANANAS | 0.95 lb @ $0.59 /lb", name: "Bananas", categorySlug: "fruit", unit: "lb" })],
      "Jewel Osco",
      [correction({ storeKey: "JEWEL OSCO", rawKey: "BANANAS", name: "Bananas", categorySlug: "fruit", location: "pantry" })],
      new Set(["fruit"]),
    );
    expect(lines[0]).toMatchObject({ appliedCorrection: true, suggestedLocation: "pantry", unit: "lb" });
  });

  it("suggests no location for lines without a correction", () => {
    const { lines } = applyCorrections([parsed()], "Walmart", [], SLUGS);
    expect(lines[0].suggestedLocation).toBeNull();
  });
});
