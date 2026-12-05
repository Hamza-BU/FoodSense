import { describe, expect, it } from "vitest";

import {
  addCheckedByDefault,
  confirmLabel,
  confirmSummary,
  fridgeScanFailureMessage,
  matchDetections,
  showsLittle,
  type FridgeDetection,
  type MatchableItem,
} from "./fridge-scan";

const seen = (name: string, categorySlug: string | null = null, confidence = 0.9): FridgeDetection => ({
  name,
  categorySlug,
  quantity: null,
  unit: null,
  confidence,
});

let n = 0;
const item = (name: string, categorySlug: string, over: Partial<MatchableItem> = {}): MatchableItem => ({
  id: `item-${++n}`,
  name,
  categorySlug,
  location: "fridge",
  status: "active",
  expiryDate: "2026-12-10",
  ...over,
});

describe("matchDetections", () => {
  it("splits into keep, add and remove", () => {
    const milk = item("Great Value 2% milk", "dairy");
    const spinach = item("Spinach", "leafy-greens");
    const ham = item("Ham", "deli-cooked-meat");
    const result = matchDetections(
      [seen("Milk", "dairy"), seen("Baby spinach", "leafy-greens"), seen("Greek yogurt", "dairy")],
      [milk, spinach, ham],
      "fridge",
    );
    expect(result.keep.map((k) => [k.detection.name, k.itemIds])).toEqual([
      ["Milk", [milk.id]],
      ["Baby spinach", [spinach.id]],
    ]);
    expect(result.add.map((d) => d.name)).toEqual(["Greek yogurt"]);
    expect(result.remove.map((i) => i.id)).toEqual([ham.id]);
  });

  it("doesn't confuse different products", () => {
    const milk = item("Milk", "dairy");
    const result = matchDetections([seen("Coconut milk", "canned-jarred")], [milk], "fridge");
    expect(result.add.map((d) => d.name)).toEqual(["Coconut milk"]);
    expect(result.remove.map((i) => i.id)).toEqual([milk.id]);
  });

  it("only compares active items in the scanned location", () => {
    const frozen = item("Peas", "frozen-foods", { location: "freezer" });
    const used = item("Peas", "vegetables", { status: "used" });
    const result = matchDetections([seen("Peas", "vegetables")], [frozen, used], "fridge");
    expect(result.add).toHaveLength(1);
    expect(result.remove).toEqual([]);
  });

  it("uses category as the tie-breaker", () => {
    const chocolate = item("Milk chocolate", "snacks");
    const milk = item("Milk", "dairy");
    const result = matchDetections([seen("Milk", "dairy")], [chocolate, milk], "fridge");
    expect(result.keep[0].itemIds).toEqual([milk.id]);
    expect(result.remove.map((i) => i.id)).toEqual([chocolate.id]);
    // Another category only matches with the same name.
    const other = item("Milk", "drinks");
    expect(matchDetections([seen("Milk", "dairy")], [other], "fridge").keep[0].itemIds).toEqual([other.id]);
  });

  it("each item matches at most one detection; a detection claims all its matches", () => {
    const a = item("Milk", "dairy");
    const b = item("Whole milk", "dairy");
    const result = matchDetections(
      [seen("Milk", "dairy", 0.6), seen("Whole milk", "dairy", 0.9)],
      [a, b],
      "fridge",
    );
    // The surer detection goes first and claims both cartons; the other is
    // still "already tracked", never an add.
    expect(result.keep).toEqual([
      { detection: seen("Milk", "dairy", 0.6), itemIds: [] },
      { detection: seen("Whole milk", "dairy", 0.9), itemIds: [a.id, b.id] },
    ]);
    expect(result.add).toEqual([]);
    const twoCartons = matchDetections([seen("Milk", "dairy")], [item("Milk", "dairy"), item("Milk", "dairy")], "fridge");
    expect(twoCartons.keep[0].itemIds).toHaveLength(2);
    expect(twoCartons.remove).toEqual([]);
  });

  it("with nothing detected, everything tracked is a (never pre-selected) remove", () => {
    const items = [item("Milk", "dairy"), item("Eggs", "eggs")];
    expect(matchDetections([], items, "fridge").remove).toHaveLength(2);
  });
});

describe("review helpers", () => {
  it("only confident adds start checked", () => {
    expect(addCheckedByDefault(0.9)).toBe(true);
    expect(addCheckedByDefault(0.5)).toBe(true);
    expect(addCheckedByDefault(0.49)).toBe(false);
  });

  it("warns when the photo shows little of what's tracked", () => {
    expect(showsLittle({ seen: 1, tracked: 10 })).toBe(true);
    expect(showsLittle({ seen: 3, tracked: 10 })).toBe(false);
    expect(showsLittle({ seen: 0, tracked: 2 })).toBe(false);
  });

  it("labels and summaries", () => {
    expect(confirmLabel(3, 1)).toBe("Add 3 · Remove 1");
    expect(confirmLabel(0, 2)).toBe("Remove 2");
    expect(confirmLabel(0, 0)).toBe("Nothing to change");
    expect(confirmSummary({ added: 3, removed: 1, skipped: 0 })).toBe("Added 3 items and removed 1");
    expect(confirmSummary({ added: 0, removed: 1, skipped: 1 })).toBe(
      "Removed 1. 1 changed meanwhile and was left as it was",
    );
  });

  it("friendly failure messages only", () => {
    expect(fridgeScanFailureMessage("too_dark")).toContain("too dark");
    expect(fridgeScanFailureMessage("Error: ECONNRESET")).toContain("Something went wrong");
  });
});
