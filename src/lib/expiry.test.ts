import { describe, expect, it } from "vitest";

import {
  addDays,
  expiryAfterEdit,
  expiryAfterMove,
  isCalendarDate,
  minDate,
  predictExpiryDate,
  resolveShelfLifeDays,
} from "./expiry";

describe("addDays", () => {
  it("adds days within a month", () => {
    expect(addDays("2026-03-10", 5)).toBe("2026-03-15");
  });

  it("crosses a month end", () => {
    expect(addDays("2026-01-30", 3)).toBe("2026-02-02");
    expect(addDays("2026-04-30", 1)).toBe("2026-05-01");
  });

  it("crosses a year end", () => {
    expect(addDays("2026-12-30", 5)).toBe("2027-01-04");
  });

  it("handles leap years", () => {
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2027-02-28", 1)).toBe("2027-03-01");
  });

  it("isn't shifted by daylight-saving changes", () => {
    // US DST starts 2026-03-08, EU DST 2026-03-29, both end in late Oct / early Nov.
    expect(addDays("2026-03-07", 1)).toBe("2026-03-08");
    expect(addDays("2026-03-28", 2)).toBe("2026-03-30");
    expect(addDays("2026-10-24", 10)).toBe("2026-11-03");
  });

  it("handles long spans", () => {
    expect(addDays("2026-06-15", 365)).toBe("2027-06-15");
  });

  it("rejects invalid dates", () => {
    expect(() => addDays("2026-02-30", 1)).toThrow();
    expect(() => addDays("2026-2-3", 1)).toThrow();
    expect(() => addDays("2026-02-03T00:00:00Z", 1)).toThrow();
  });
});

describe("isCalendarDate / minDate", () => {
  it("validates dates", () => {
    expect(isCalendarDate("2028-02-29")).toBe(true);
    expect(isCalendarDate("2027-02-29")).toBe(false);
    expect(isCalendarDate("not a date")).toBe(false);
  });

  it("returns the earlier date, across months and years", () => {
    expect(minDate("2026-12-31", "2027-01-01")).toBe("2026-12-31");
    expect(minDate("2026-10-02", "2026-09-30")).toBe("2026-09-30");
  });
});

describe("predictExpiryDate", () => {
  it("predicts purchaseDate + days when there's no printed date", () => {
    expect(predictExpiryDate({ purchaseDate: "2026-11-30", days: 7 })).toEqual({
      expiryDate: "2026-12-07",
      expirySource: "predicted",
    });
  });

  it("uses the printed date when given, even if it's sooner or later than predicted", () => {
    expect(
      predictExpiryDate({ purchaseDate: "2026-11-30", days: 7, printedDate: "2026-12-02" }),
    ).toEqual({ expiryDate: "2026-12-02", expirySource: "printed" });
    expect(
      predictExpiryDate({ purchaseDate: "2026-11-30", days: 7, printedDate: "2027-05-01" }),
    ).toEqual({ expiryDate: "2027-05-01", expirySource: "printed" });
  });

  it("treats a null printed date as missing", () => {
    expect(
      predictExpiryDate({ purchaseDate: "2026-11-30", days: 2, printedDate: null }).expirySource,
    ).toBe("predicted");
  });

  it("predicts across month and year boundaries", () => {
    expect(predictExpiryDate({ purchaseDate: "2026-01-31", days: 1 }).expiryDate).toBe(
      "2026-02-01",
    );
    expect(predictExpiryDate({ purchaseDate: "2026-12-29", days: 7 }).expiryDate).toBe(
      "2027-01-05",
    );
  });

  it("allows 0 days (expires the day it's bought)", () => {
    expect(predictExpiryDate({ purchaseDate: "2026-11-30", days: 0 }).expiryDate).toBe(
      "2026-11-30",
    );
  });

  it("rejects bad input", () => {
    expect(() => predictExpiryDate({ purchaseDate: "2026-11-30", days: -1 })).toThrow();
    expect(() => predictExpiryDate({ purchaseDate: "2026-11-30", days: 1.5 })).toThrow();
    expect(() =>
      predictExpiryDate({ purchaseDate: "2026-11-30", days: 3, printedDate: "2026-13-01" }),
    ).toThrow();
  });
});

describe("expiryAfterMove", () => {
  const today = "2026-11-30";

  describe("into the freezer", () => {
    it("restarts the clock: today + freezer days", () => {
      expect(
        expiryAfterMove({
          from: "fridge",
          to: "freezer",
          currentExpiryDate: "2026-12-01",
          currentExpirySource: "predicted",
          newLocationDays: 120,
          today,
        }),
      ).toEqual({ expiryDate: "2027-03-30", expirySource: "predicted" });
    });

    it("replaces a printed date with a predicted one", () => {
      expect(
        expiryAfterMove({
          from: "fridge",
          to: "freezer",
          currentExpiryDate: "2026-12-03",
          currentExpirySource: "printed",
          newLocationDays: 90,
          today,
        }),
      ).toEqual({ expiryDate: "2027-02-28", expirySource: "predicted" });
    });

    it("restarts from today even if expiry is today", () => {
      expect(
        expiryAfterMove({
          from: "pantry",
          to: "freezer",
          currentExpiryDate: today,
          currentExpirySource: "predicted",
          newLocationDays: 90,
          today,
        }).expiryDate,
      ).toBe("2027-02-28");
    });

    it("doesn't extend an item that has already expired", () => {
      expect(
        expiryAfterMove({
          from: "fridge",
          to: "freezer",
          currentExpiryDate: "2026-11-28",
          currentExpirySource: "printed",
          newLocationDays: 120,
          today,
        }),
      ).toEqual({ expiryDate: "2026-11-28", expirySource: "printed" });
    });

    it("crosses a leap day", () => {
      expect(
        expiryAfterMove({
          from: "fridge",
          to: "freezer",
          currentExpiryDate: "2028-02-01",
          currentExpirySource: "predicted",
          newLocationDays: 30,
          today: "2028-01-31",
        }).expiryDate,
      ).toBe("2028-03-01");
    });
  });

  describe("out of the freezer", () => {
    it("gives today + the new location's days when that's sooner than the old expiry", () => {
      expect(
        expiryAfterMove({
          from: "freezer",
          to: "fridge",
          currentExpiryDate: "2027-03-01",
          currentExpirySource: "predicted",
          newLocationDays: 2,
          today,
        }),
      ).toEqual({ expiryDate: "2026-12-02", expirySource: "predicted" });
    });

    it("is capped at the old expiry", () => {
      expect(
        expiryAfterMove({
          from: "freezer",
          to: "fridge",
          currentExpiryDate: "2026-12-01",
          currentExpirySource: "predicted",
          newLocationDays: 3,
          today,
        }),
      ).toEqual({ expiryDate: "2026-12-01", expirySource: "predicted" });
    });

    it("keeps the old source when capped", () => {
      expect(
        expiryAfterMove({
          from: "freezer",
          to: "pantry",
          currentExpiryDate: "2026-12-05",
          currentExpirySource: "manual",
          newLocationDays: 30,
          today,
        }),
      ).toEqual({ expiryDate: "2026-12-05", expirySource: "manual" });
    });

    it("never moves an expired item's date later", () => {
      expect(
        expiryAfterMove({
          from: "freezer",
          to: "fridge",
          currentExpiryDate: "2026-11-01",
          currentExpirySource: "predicted",
          newLocationDays: 3,
          today,
        }).expiryDate,
      ).toBe("2026-11-01");
    });

    it("crosses a year end", () => {
      expect(
        expiryAfterMove({
          from: "freezer",
          to: "fridge",
          currentExpiryDate: "2027-04-01",
          currentExpirySource: "predicted",
          newLocationDays: 3,
          today: "2026-12-30",
        }).expiryDate,
      ).toBe("2027-01-02");
    });
  });

  describe("other moves", () => {
    it("caps fridge ↔ pantry moves at the old expiry too", () => {
      // An opened can moved to the fridge: shorter fridge life wins.
      expect(
        expiryAfterMove({
          from: "pantry",
          to: "fridge",
          currentExpiryDate: "2027-09-01",
          currentExpirySource: "printed",
          newLocationDays: 4,
          today,
        }),
      ).toEqual({ expiryDate: "2026-12-04", expirySource: "predicted" });
      // Moving to a longer-lasting location never extends the date.
      expect(
        expiryAfterMove({
          from: "fridge",
          to: "pantry",
          currentExpiryDate: "2026-12-03",
          currentExpirySource: "predicted",
          newLocationDays: 30,
          today,
        }).expiryDate,
      ).toBe("2026-12-03");
    });

    it("changes nothing when the location is the same", () => {
      expect(
        expiryAfterMove({
          from: "freezer",
          to: "freezer",
          currentExpiryDate: "2027-01-15",
          currentExpirySource: "printed",
          newLocationDays: 90,
          today,
        }),
      ).toEqual({ expiryDate: "2027-01-15", expirySource: "printed" });
    });
  });
});

describe("resolveShelfLifeDays", () => {
  const meat = { fridge: 2, freezer: 120 };
  const dryGoods = { pantry: 180, freezer: 365 };

  it("uses the rule for the location when there is one", () => {
    expect(
      resolveShelfLifeDays({ categorySlug: "meat-poultry", location: "fridge", rules: meat }),
    ).toEqual({ days: 2, basis: "rule" });
  });

  it("gives a perishable category 0 days where it has no rule (raw meat in the pantry)", () => {
    const resolved = resolveShelfLifeDays({
      categorySlug: "meat-poultry",
      location: "pantry",
      rules: meat,
    });
    expect(resolved).toEqual({ days: 0, basis: "perishable" });
    // Expires on the purchase date itself.
    expect(
      predictExpiryDate({ purchaseDate: "2026-11-30", days: resolved.days }).expiryDate,
    ).toBe("2026-11-30");
  });

  it("treats frozen food in the pantry as perishable", () => {
    expect(
      resolveShelfLifeDays({
        categorySlug: "frozen-foods",
        location: "pantry",
        rules: { fridge: 2, freezer: 180 },
      }),
    ).toEqual({ days: 0, basis: "perishable" });
  });

  it("gives a non-perishable category its shortest rule where it has no rule", () => {
    expect(
      resolveShelfLifeDays({ categorySlug: "dry-goods", location: "fridge", rules: dryGoods }),
    ).toEqual({ days: 180, basis: "shortest" });
    expect(
      resolveShelfLifeDays({
        categorySlug: "canned-jarred",
        location: "freezer",
        rules: { pantry: 365, fridge: 4 },
      }),
    ).toEqual({ days: 4, basis: "shortest" });
  });

  it("uses the generic fallback only for a category with no rules at all", () => {
    expect(
      resolveShelfLifeDays({ categorySlug: "new-category", location: "pantry", rules: {} }),
    ).toEqual({ days: 30, basis: "fallback" });
    expect(
      resolveShelfLifeDays({ categorySlug: "new-category", location: "fridge", rules: undefined }),
    ).toEqual({ days: 3, basis: "fallback" });
    // A perishable category is still 0 days, even with no rules.
    expect(
      resolveShelfLifeDays({ categorySlug: "seafood", location: "pantry", rules: undefined }),
    ).toEqual({ days: 0, basis: "perishable" });
  });

  it("is overridden by a printed date, even when the rule is missing", () => {
    const { days } = resolveShelfLifeDays({
      categorySlug: "meat-poultry",
      location: "pantry",
      rules: meat,
    });
    expect(
      predictExpiryDate({ purchaseDate: "2026-11-30", days, printedDate: "2026-12-04" }),
    ).toEqual({ expiryDate: "2026-12-04", expirySource: "printed" });
  });
});

describe("expiryAfterEdit", () => {
  const before = {
    categorySlug: "dairy",
    location: "fridge" as const,
    purchaseDate: "2026-11-30",
    expiryDate: "2026-12-07",
    expirySource: "predicted" as const,
  };
  const same = { categorySlug: "dairy", location: "fridge" as const, purchaseDate: "2026-11-30" };

  it("keeps the expiry when nothing relevant changed", () => {
    expect(expiryAfterEdit({ before, after: same, manualExpiryDate: null, days: 7 })).toEqual({
      expiryDate: "2026-12-07",
      expirySource: "predicted",
      reason: "unchanged",
    });
  });

  it("recomputes from the purchase date when category, location or purchase date change", () => {
    expect(
      expiryAfterEdit({
        before,
        after: { ...same, categorySlug: "cheese" },
        manualExpiryDate: null,
        days: 14,
      }),
    ).toEqual({ expiryDate: "2026-12-14", expirySource: "predicted", reason: "recomputed" });
    expect(
      expiryAfterEdit({
        before,
        after: { ...same, purchaseDate: "2026-11-28" },
        manualExpiryDate: null,
        days: 7,
      }).expiryDate,
    ).toBe("2026-12-05");
    expect(
      expiryAfterEdit({
        before,
        after: { ...same, location: "freezer" },
        manualExpiryDate: null,
        days: 90,
      }).expiryDate,
    ).toBe("2027-02-28");
  });

  it("recomputes a manual date too when the details change", () => {
    expect(
      expiryAfterEdit({
        before: { ...before, expirySource: "manual" },
        after: { ...same, categorySlug: "cheese" },
        manualExpiryDate: null,
        days: 14,
      }).expirySource,
    ).toBe("predicted");
  });

  it("never recomputes a printed date", () => {
    expect(
      expiryAfterEdit({
        before: { ...before, expirySource: "printed" },
        after: { ...same, categorySlug: "cheese", location: "freezer" },
        manualExpiryDate: null,
        days: 120,
      }),
    ).toEqual({ expiryDate: "2026-12-07", expirySource: "printed", reason: "unchanged" });
  });

  it("lets a typed date override everything, even a printed one", () => {
    expect(
      expiryAfterEdit({
        before: { ...before, expirySource: "printed" },
        after: { ...same, categorySlug: "cheese" },
        manualExpiryDate: "2027-01-10",
        days: 14,
      }),
    ).toEqual({ expiryDate: "2027-01-10", expirySource: "manual", reason: "manual" });
  });
});
