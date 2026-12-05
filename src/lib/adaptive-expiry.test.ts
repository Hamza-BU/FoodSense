import { describe, expect, it } from "vitest";

import {
  adaptShelfLifeDays,
  adjustmentNote,
  applyAdjustments,
  baseRuleDays,
  itemAdjustmentNote,
  MAX_OBSERVATIONS,
  observationsFromEvents,
  resolveHouseholdDays,
  toObservation,
  type FinishedItemEvent,
  type HouseholdShelfLife,
  type ShelfLifeObservation,
} from "./adaptive-expiry";
import { predictExpiryDate } from "./expiry";

const wasted = (days: number): ShelfLifeObservation => ({ days, kind: "wasted" });
const lasted = (days: number): ShelfLifeObservation => ({ days, kind: "lasted" });

describe("adaptShelfLifeDays", () => {
  const adapt = (observations: ShelfLifeObservation[], baseDays = 6, location: "fridge" | "freezer" | "pantry" = "fridge") =>
    adaptShelfLifeDays({ baseDays, location, observations });

  it("no data → the base rule", () => {
    expect(adapt([])).toEqual({ days: 6, sampleCount: 0, confidence: 0, changed: false });
  });

  it("1–2 observations → the base rule", () => {
    expect(adapt([wasted(3)])).toMatchObject({ days: 6, sampleCount: 1, changed: false });
    expect(adapt([wasted(3), wasted(3)])).toMatchObject({ days: 6, sampleCount: 2, changed: false });
  });

  it("consistent waste earlier → shorter, but blended with the rule", () => {
    const three = adapt([wasted(3), wasted(3), wasted(3)]);
    expect(three.changed).toBe(true);
    expect(three.days).toBe(5); // (3·6 + 2.71·3) / 5.71 ≈ 4.6
    const many = adapt(Array.from({ length: 10 }, () => wasted(3)));
    expect(many.days).toBe(4);
    expect(many.confidence).toBeGreaterThan(three.confidence);
  });

  it("consistent use after the expiry → longer, but capped at 2× the rule", () => {
    const later = adapt(Array.from({ length: 10 }, () => lasted(10)));
    expect(later.days).toBeGreaterThan(6);
    expect(later.days).toBeLessThanOrEqual(10);
    // 17 is within the 3× outlier limit; the result still stops at 2×.
    const muchLater = adaptShelfLifeDays({
      baseDays: 6,
      location: "pantry",
      observations: Array.from({ length: 20 }, () => wasted(17)),
    });
    expect(muchLater.days).toBe(12);
  });

  it("never goes below 50% of the rule or below 1 day", () => {
    expect(adapt(Array.from({ length: 20 }, () => wasted(2)), 6).days).toBe(3);
    expect(adapt(Array.from({ length: 20 }, () => wasted(1)), 2).days).toBe(1);
    expect(adapt(Array.from({ length: 20 }, () => wasted(1)), 1).days).toBe(1);
  });

  it("mixed data leans shorter (waste counts more than 'lasted at least')", () => {
    // Equal and opposite: 3 days early vs 3 days late, alternating.
    const mixed = Array.from({ length: 12 }, (_, i) => (i % 2 === 0 ? wasted(3) : lasted(9)));
    expect(adapt(mixed).days).toBeLessThan(6);
  });

  it("recent observations count more", () => {
    const recentShort = [...Array.from({ length: 5 }, () => wasted(3)), ...Array.from({ length: 5 }, () => wasted(9))];
    const recentLong = [...recentShort].reverse();
    expect(adapt(recentShort).days).toBeLessThan(adapt(recentLong).days);
  });

  it("ignores outliers (beyond 3× or under 1/3 of the rule)", () => {
    expect(adapt([wasted(1), wasted(30), wasted(19), wasted(3)])).toMatchObject({
      sampleCount: 1,
      changed: false,
    });
    // The outliers don't pull the result either way.
    const withOutliers = adapt([wasted(30), wasted(3), wasted(1), wasted(3), wasted(3)]);
    expect(withOutliers.days).toBe(adapt([wasted(3), wasted(3), wasted(3)]).days);
  });

  it("uses at most the newest MAX_OBSERVATIONS", () => {
    const old = Array.from({ length: 50 }, () => wasted(3));
    const result = adapt([...Array.from({ length: MAX_OBSERVATIONS }, () => wasted(6)), ...old]);
    expect(result).toMatchObject({ days: 6, sampleCount: MAX_OBSERVATIONS, changed: false });
  });

  it("the freezer never changes", () => {
    expect(adapt(Array.from({ length: 20 }, () => wasted(60)), 120, "freezer")).toEqual({
      days: 120,
      sampleCount: 0,
      confidence: 0,
      changed: false,
    });
  });

  it("a 0-day rule is never adapted", () => {
    expect(adapt(Array.from({ length: 5 }, () => wasted(2)), 0).days).toBe(0);
  });
});

describe("toObservation", () => {
  const base: FinishedItemEvent = {
    itemId: "i1",
    type: "wasted",
    at: "2026-12-04T18:00:00Z",
    addedAt: "2026-12-01T18:00:00Z",
    timeZone: "UTC",
    purchaseDate: "2026-12-01",
    expiryDate: "2026-12-07",
    expirySource: "predicted",
    predictedDays: 6,
    moved: false,
  };

  it("wasted → days from purchase to the waste date", () => {
    expect(toObservation(base, 6)).toEqual({ days: 3, kind: "wasted" });
  });

  it("wasted after the expected date only confirms it (never lengthens)", () => {
    expect(toObservation({ ...base, at: "2026-12-20T18:00:00Z" }, 6)).toEqual({ days: 6, kind: "wasted" });
    // Printed/manual dates: capped at the base rule.
    expect(
      toObservation({ ...base, expirySource: "printed", predictedDays: null, at: "2026-12-20T18:00:00Z" }, 6),
    ).toEqual({ days: 6, kind: "wasted" });
  });

  it("used after the predicted expiry → lasted at least that long", () => {
    expect(toObservation({ ...base, type: "used", at: "2026-12-09T12:00:00Z" }, 6)).toEqual({
      days: 8,
      kind: "lasted",
    });
  });

  it("used on or before the expiry teaches nothing", () => {
    expect(toObservation({ ...base, type: "used", at: "2026-12-03T12:00:00Z" }, 6)).toBeNull();
    expect(toObservation({ ...base, type: "used", at: "2026-12-07T12:00:00Z" }, 6)).toBeNull();
  });

  it("no lower bound from printed or manual dates", () => {
    const late = { ...base, type: "used" as const, at: "2026-12-12T12:00:00Z" };
    expect(toObservation({ ...late, expirySource: "printed" }, 6)).toBeNull();
    expect(toObservation({ ...late, expirySource: "manual" }, 6)).toBeNull();
  });

  it("skips bad data: moved, no snapshot, negative days, wasted the day it was added", () => {
    expect(toObservation({ ...base, moved: true }, 6)).toBeNull();
    expect(toObservation({ ...base, purchaseDate: null }, 6)).toBeNull();
    expect(toObservation({ ...base, purchaseDate: "2026-12-10" }, 6)).toBeNull();
    expect(toObservation({ ...base, addedAt: "2026-12-04T08:00:00Z" }, 6)).toBeNull();
  });

  it("uses the user's local date", () => {
    // 03:30 UTC on Dec 5 is still Dec 4 in New York.
    const event = { ...base, at: "2026-12-05T03:30:00Z", timeZone: "America/New_York" };
    expect(toObservation(event, 6)).toEqual({ days: 3, kind: "wasted" });
    expect(toObservation({ ...event, timeZone: "UTC" }, 6)).toEqual({ days: 4, kind: "wasted" });
    // An unknown timezone falls back to UTC instead of throwing.
    expect(toObservation({ ...event, timeZone: "Mars/Base" }, 6)).toEqual({ days: 4, kind: "wasted" });
  });
});

describe("observationsFromEvents", () => {
  const event = (over: Partial<FinishedItemEvent>): FinishedItemEvent => ({
    itemId: "i1",
    type: "wasted",
    at: "2026-12-04T12:00:00Z",
    addedAt: "2026-11-30T12:00:00Z",
    timeZone: "UTC",
    purchaseDate: "2026-11-30",
    expiryDate: "2026-12-06",
    expirySource: "predicted",
    predictedDays: 6,
    moved: false,
    ...over,
  });

  it("one observation per item, preferring its first waste, newest item first", () => {
    const result = observationsFromEvents(
      [
        event({ itemId: "a", type: "wasted", at: "2026-12-03T12:00:00Z" }), // 3 days
        event({ itemId: "a", type: "wasted", at: "2026-12-05T12:00:00Z" }),
        event({ itemId: "a", type: "used", at: "2026-12-10T12:00:00Z" }),
        event({ itemId: "b", type: "used", at: "2026-12-09T12:00:00Z" }), // lasted 9
        event({ itemId: "c", type: "used", at: "2026-12-02T12:00:00Z" }), // ignored (early)
      ],
      6,
    );
    expect(result).toEqual([lasted(9), wasted(3)]);
  });
});

describe("household rules", () => {
  const shelfLife: HouseholdShelfLife = {
    rules: applyAdjustments(
      { berries: { fridge: 6, freezer: 240 }, dairy: { fridge: 7 } },
      { berries: { fridge: { days: 4, baseDays: 6, sampleCount: 5 } }, dairy: { pantry: { days: 2, baseDays: 2, sampleCount: 3 } } },
    ),
    adjustments: { berries: { fridge: { days: 4, baseDays: 6, sampleCount: 5 } } },
  };

  it("learned days replace only existing rules", () => {
    expect(shelfLife.rules.berries).toEqual({ fridge: 4, freezer: 240 });
    expect(shelfLife.rules.dairy).toEqual({ fridge: 7 });
  });

  it("resolves like the server and says when a learned value was used", () => {
    const fridge = resolveHouseholdDays({ categorySlug: "berries", location: "fridge", shelfLife });
    expect(fridge).toMatchObject({ days: 4, basis: "rule", adjustment: { baseDays: 6 } });
    expect(predictExpiryDate({ purchaseDate: "2026-12-01", days: fridge.days }).expiryDate).toBe("2026-12-05");
    expect(resolveHouseholdDays({ categorySlug: "berries", location: "freezer", shelfLife }).adjustment).toBeNull();
    expect(baseRuleDays(shelfLife, "berries", "fridge")).toBe(6);
    expect(baseRuleDays(shelfLife, "dairy", "fridge")).toBe(7);
  });

  it("explains adjusted items, and only those", () => {
    const item = { categorySlug: "berries", location: "fridge" as const, expirySource: "predicted" as const, predictedDays: 4 };
    expect(itemAdjustmentNote({ item, categoryName: "Berries", shelfLife })).toBe(
      "Adjusted for your household: Berries keeps about 4 days in the fridge for you (USDA says 6).",
    );
    expect(itemAdjustmentNote({ item: { ...item, predictedDays: 6 }, categoryName: "Berries", shelfLife })).toBeNull();
    expect(itemAdjustmentNote({ item: { ...item, predictedDays: null }, categoryName: "Berries", shelfLife })).toBeNull();
    expect(itemAdjustmentNote({ item: { ...item, expirySource: "printed" }, categoryName: "Berries", shelfLife })).toBeNull();
    expect(adjustmentNote({ categoryName: "Eggs", location: "fridge", days: 1, baseDays: 2 })).toContain("1 day ");
  });
});
