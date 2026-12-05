import { describe, expect, it } from "vitest";

import {
  buildInsights,
  eventValueCents,
  formatEstimate,
  formatMoney,
  insightsHref,
  monthStartsBetween,
  parseInsightRange,
  rangeQueryStart,
  rangeStartDate,
  repeatedWastedItems,
  tally,
  topWastedCategories,
  usedRate,
  usedVsWastedSummary,
  wasteSummary,
  weekChange,
  weekLabel,
  weekStart,
  weekStartsBetween,
  type InsightEvent,
} from "./insights";

// 2026-12-05 is a Saturday; its week starts Monday 2026-11-30.
const TODAY = "2026-12-05";

let nextId = 0;
function event(overrides: Partial<InsightEvent> = {}): InsightEvent {
  nextId += 1;
  return {
    id: `e${nextId}`,
    itemId: `item${nextId}`,
    type: "wasted",
    itemName: "Spinach",
    categorySlug: "leafy-greens",
    categoryName: "Leafy greens",
    quantity: 1,
    priceCents: 300,
    categoryAvgPriceCents: 250,
    addedQuantity: 1,
    createdAt: new Date("2026-12-02T12:00:00Z"),
    ...overrides,
  };
}

describe("parseInsightRange / insightsHref", () => {
  it("accepts the three ranges", () => {
    expect(parseInsightRange("4w")).toBe("4w");
    expect(parseInsightRange("8w")).toBe("8w");
    expect(parseInsightRange("all")).toBe("all");
    expect(parseInsightRange(["all", "4w"])).toBe("all");
  });

  it("falls back to 8 weeks for missing or bad input", () => {
    for (const bad of [undefined, "", "12w", "ALL", "4w ", "<script>", []]) {
      expect(parseInsightRange(bad)).toBe("8w");
    }
  });

  it("leaves the default out of the URL", () => {
    expect(insightsHref("8w")).toBe("/insights");
    expect(insightsHref("4w")).toBe("/insights?range=4w");
    expect(insightsHref("all")).toBe("/insights?range=all");
  });
});

describe("weeks", () => {
  it("starts weeks on Monday", () => {
    expect(weekStart("2026-11-30")).toBe("2026-11-30"); // Monday
    expect(weekStart("2026-12-05")).toBe("2026-11-30"); // Saturday
    expect(weekStart("2026-12-06")).toBe("2026-11-30"); // Sunday
    expect(weekStart("2027-01-01")).toBe("2026-12-28"); // across a year end
  });

  it("lists every week with no gaps", () => {
    expect(weekStartsBetween("2026-11-12", TODAY)).toEqual([
      "2026-11-09",
      "2026-11-16",
      "2026-11-23",
      "2026-11-30",
    ]);
  });

  it("lists months across a year end", () => {
    expect(monthStartsBetween("2025-11-20", "2026-02-03")).toEqual([
      "2025-11-01",
      "2025-12-01",
      "2026-01-01",
      "2026-02-01",
    ]);
  });

  it("labels weeks like Nov 24", () => {
    expect(weekLabel("2026-11-23")).toBe("Nov 23");
  });

  it("works out the range start and a safe query start", () => {
    expect(rangeStartDate("8w", TODAY)).toBe("2026-10-12");
    expect(rangeStartDate("4w", TODAY)).toBe("2026-11-09");
    expect(rangeStartDate("all", TODAY)).toBeNull();
    // A day early, so every timezone's local Monday is covered.
    expect(rangeQueryStart("4w", TODAY)?.toISOString()).toBe("2026-11-08T00:00:00.000Z");
    expect(rangeQueryStart("all", TODAY)).toBeNull();
  });
});

describe("eventValueCents", () => {
  it("uses the event's own price first", () => {
    expect(eventValueCents(event({ priceCents: 420 }))).toBe(420);
  });

  it("falls back to the category average for a used item with no price", () => {
    expect(eventValueCents(event({ type: "used", priceCents: null, quantity: 2, addedQuantity: 2 }))).toBe(250);
  });

  it("scales the category average for partly_used by the share of the item", () => {
    // 1 of 4 apples used: a quarter of the average.
    expect(
      eventValueCents(event({ type: "partly_used", priceCents: null, quantity: 1, addedQuantity: 4 })),
    ).toBe(62); // estimateWasteCents rounds what's left (188) and takes the rest
    // The rest used later: 3 of 4.
    expect(eventValueCents(event({ type: "used", priceCents: null, quantity: 3, addedQuantity: 4 }))).toBe(187);
  });

  it("leaves partial events out when the item's size is unknown, never $0", () => {
    expect(
      eventValueCents(event({ type: "partly_used", priceCents: null, addedQuantity: null })),
    ).toBeNull();
    // A whole "used" is still the whole item.
    expect(eventValueCents(event({ type: "used", priceCents: null, addedQuantity: null }))).toBe(250);
  });

  it("is null with no price and no category average", () => {
    expect(eventValueCents(event({ priceCents: null, categoryAvgPriceCents: null }))).toBeNull();
  });
});

describe("tally", () => {
  it("counts distinct items and adds up known values", () => {
    const t = tally([
      event({ itemId: "milk", priceCents: 100 }),
      event({ itemId: "milk", priceCents: 50 }), // the same carton, used in two goes
      event({ itemId: null, priceCents: null, categoryAvgPriceCents: null }), // deleted item, no price
    ]);
    expect(t).toEqual({ items: 2, cents: 150, unvalued: 1 });
  });

  it("has a null value when nothing could be valued", () => {
    expect(tally([event({ priceCents: null, categoryAvgPriceCents: null })]).cents).toBeNull();
    expect(tally([])).toEqual({ items: 0, cents: null, unvalued: 0 });
  });

  it("works out the used rate", () => {
    expect(usedRate({ items: 8, cents: null, unvalued: 0 }, { items: 2, cents: null, unvalued: 0 })).toBe(0.8);
    expect(usedRate(tally([]), tally([]))).toBeNull();
  });
});

describe("money", () => {
  it("drops decimals from $10 up and marks estimates", () => {
    expect(formatMoney(450)).toBe("$4.50");
    expect(formatMoney(1449)).toBe("$14");
    expect(formatMoney(1000)).toBe("$10");
    expect(formatEstimate(2200)).toBe("~$22");
  });
});

describe("weekChange", () => {
  const t = (items: number, cents: number | null, unvalued = 0) => ({ items, cents, unvalued });

  it("compares dollars when both weeks are valued", () => {
    expect(weekChange(t(2, 1400), t(3, 2200))).toEqual({ direction: "down", text: "Down ~$8.00 from last week" });
    expect(weekChange(t(2, 1400), t(0, null))).toEqual({ direction: "up", text: "Up ~$14 from last week" });
  });

  it("compares items when a value is missing", () => {
    expect(weekChange(t(3, null, 3), t(1, 200))).toEqual({ direction: "up", text: "Up 2 items from last week" });
  });

  it("handles no waste and no change", () => {
    expect(weekChange(t(0, null), t(0, null)).direction).toBe("same");
    expect(weekChange(t(1, 500), t(2, 500)).text).toBe("Same as last week");
  });
});

describe("top categories and repeated items", () => {
  it("ranks categories by value, with bars relative to the top one", () => {
    const rows = topWastedCategories([
      event({ categorySlug: "dairy", categoryName: "Dairy", priceCents: 400 }),
      event({ categorySlug: "dairy", categoryName: "Dairy", priceCents: 400 }),
      event({ categorySlug: "fruit", categoryName: "Fruit", priceCents: 200 }),
      event({ type: "used", categorySlug: "meat-poultry", priceCents: 9000 }), // not waste
    ]);
    expect(rows.map((r) => [r.name, r.items, r.cents, r.share])).toEqual([
      ["Dairy", 2, 800, 1],
      ["Fruit", 1, 200, 0.25],
    ]);
  });

  it("keeps at most five and names unknown categories from the slug", () => {
    const events = ["a", "b", "c", "d", "e", "f"].map((s, i) =>
      event({ categorySlug: `cat-${s}`, categoryName: null, priceCents: 100 * (i + 1) }),
    );
    const rows = topWastedCategories(events);
    expect(rows).toHaveLength(5);
    expect(rows[0].name).toBe("Cat f");
  });

  it("finds items wasted more than once, counting each item once", () => {
    const rows = repeatedWastedItems([
      event({ itemName: "Spinach", itemId: "s1" }),
      event({ itemName: "spinach ", itemId: "s2" }),
      event({ itemName: "Spinach", itemId: "s3" }),
      event({ itemName: "Bread", itemId: "b1", categorySlug: "bread-bakery" }),
      event({ itemName: "Bread", itemId: "b1", categorySlug: "bread-bakery" }), // same loaf, twice
      event({ itemName: "Milk", itemId: "m1", type: "used" }),
      event({ itemName: "Milk", itemId: "m2", type: "used" }),
    ]);
    expect(rows).toEqual([{ name: "Spinach", times: 3, tip: "Buy less at a time, or use it early in the week" }]);
  });
});

describe("buildInsights", () => {
  it("puts an event late on Sunday night local time in that week, though it's Monday in UTC", () => {
    // Sunday Nov 29, 22:30 in New York = Monday Nov 30, 03:30 UTC.
    const late = event({ createdAt: new Date("2026-11-30T03:30:00Z"), priceCents: 500 });
    const inNewYork = buildInsights({ events: [late], today: TODAY, timeZone: "America/New_York", range: "8w" });
    expect(inNewYork.lastWeek.wasted.items).toBe(1);
    expect(inNewYork.thisWeek.wasted.items).toBe(0);
    expect(inNewYork.buckets.find((b) => b.start === "2026-11-23")?.wastedCents).toBe(500);

    const inUtc = buildInsights({ events: [late], today: TODAY, timeZone: "UTC", range: "8w" });
    expect(inUtc.thisWeek.wasted.items).toBe(1);
  });

  it("includes weeks with no events, oldest first", () => {
    const insights = buildInsights({ events: [], today: TODAY, timeZone: "UTC", range: "8w" });
    expect(insights.granularity).toBe("week");
    expect(insights.buckets).toHaveLength(8);
    expect(insights.buckets[0].start).toBe("2026-10-12");
    expect(insights.buckets[7].start).toBe("2026-11-30");
    expect(insights.buckets.every((b) => b.usedItems === 0 && b.wastedCents === 0)).toBe(true);
    expect(insights.totals.usedRate).toBeNull();
  });

  it("counts null prices as items but not as $0, and partly_used as use", () => {
    const insights = buildInsights({
      events: [
        event({ type: "wasted", priceCents: null, categoryAvgPriceCents: null }),
        event({ type: "partly_used", priceCents: null, quantity: 1, addedQuantity: 2 }),
        event({ type: "used", priceCents: 300 }),
      ],
      today: TODAY,
      timeZone: "UTC",
      range: "4w",
    });
    expect(insights.thisWeek.wasted).toEqual({ items: 1, cents: null, unvalued: 1 });
    expect(insights.thisWeek.used).toEqual({ items: 2, cents: 125 + 300, unvalued: 0 });
    expect(insights.totals.usedRate).toBeCloseTo(2 / 3);
    const week = insights.buckets.at(-1);
    expect(week).toMatchObject({ wastedItems: 1, wastedCents: 0, wastedUnvalued: 1, usedItems: 2 });
  });

  it("only counts the selected range in totals, but always has this and last week", () => {
    const old = event({ createdAt: new Date("2026-10-01T12:00:00Z") });
    const recent = event({ createdAt: new Date("2026-11-25T12:00:00Z") });
    const four = buildInsights({ events: [old, recent], today: TODAY, timeZone: "UTC", range: "4w" });
    expect(four.totals.wasted.items).toBe(1);
    expect(four.lastWeek.wasted.items).toBe(1);
  });

  it("charts all time by week, or by month once it spans more than 12 weeks", () => {
    const recent = event({ createdAt: new Date("2026-11-10T12:00:00Z") });
    const short = buildInsights({ events: [recent], today: TODAY, timeZone: "UTC", range: "all" });
    expect(short.granularity).toBe("week");
    expect(short.buckets[0].start).toBe("2026-11-09");

    const old = event({ createdAt: new Date("2025-12-20T12:00:00Z"), priceCents: 700 });
    const long = buildInsights({ events: [old, recent], today: TODAY, timeZone: "UTC", range: "all" });
    expect(long.granularity).toBe("month");
    expect(long.buckets).toHaveLength(13);
    expect(long.buckets[0]).toMatchObject({ start: "2025-12-01", label: "Dec 2025", wastedCents: 700 });
  });

  it("writes plain-text summaries", () => {
    const insights = buildInsights({
      events: [
        event({ priceCents: 1400 }),
        event({ createdAt: new Date("2026-11-25T12:00:00Z"), priceCents: 2200 }),
        event({ type: "used", priceCents: 500 }),
        event({ type: "used", priceCents: 500 }),
      ],
      today: TODAY,
      timeZone: "UTC",
      range: "8w",
    });
    expect(wasteSummary(insights)).toBe(
      "You wasted ~$14 this week, down from ~$22 last week. In the last 8 weeks: 2 items wasted, ~$36.",
    );
    expect(usedVsWastedSummary(insights)).toBe(
      "In the last 8 weeks you used 2 items and wasted 2: 50% used.",
    );
  });
});
