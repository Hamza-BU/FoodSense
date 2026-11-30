import { describe, expect, it } from "vitest";

import { daysBetween } from "./expiry";
import {
  daysUntilExpiry,
  expiryBadgeLabel,
  expiryGroup,
  expiryTone,
  groupByExpiry,
} from "./expiry-status";

const today = "2026-11-30";

describe("daysUntilExpiry", () => {
  it("is 0 on the expiry day, negative after, positive before", () => {
    expect(daysUntilExpiry("2026-11-30", today)).toBe(0);
    expect(daysUntilExpiry("2026-11-28", today)).toBe(-2);
    expect(daysUntilExpiry("2026-12-01", today)).toBe(1);
  });

  it("counts across month and year ends", () => {
    expect(daysUntilExpiry("2027-01-01", "2026-12-31")).toBe(1);
    expect(daysUntilExpiry("2026-12-31", "2027-01-02")).toBe(-2);
    expect(daysUntilExpiry("2028-03-01", "2028-02-28")).toBe(2); // leap year
  });

  it("isn't thrown off by daylight-saving changes", () => {
    expect(daysBetween("2026-03-07", "2026-03-09")).toBe(2);
    expect(daysBetween("2026-10-24", "2026-11-03")).toBe(10);
  });
});

describe("expiryGroup", () => {
  it("groups expired, today and tomorrow", () => {
    expect(expiryGroup(-30)).toBe("expired");
    expect(expiryGroup(-1)).toBe("expired");
    expect(expiryGroup(0)).toBe("today");
    expect(expiryGroup(1)).toBe("tomorrow");
  });

  it("puts 2 to 7 days in 'this week' and 8+ in 'later'", () => {
    expect(expiryGroup(2)).toBe("this-week");
    expect(expiryGroup(7)).toBe("this-week");
    expect(expiryGroup(8)).toBe("later");
    expect(expiryGroup(365)).toBe("later");
  });
});

describe("expiryTone", () => {
  it("is red for expired/today, amber for 1-3 days, neutral after", () => {
    expect(expiryTone(-1)).toBe("danger");
    expect(expiryTone(0)).toBe("danger");
    expect(expiryTone(1)).toBe("warning");
    expect(expiryTone(3)).toBe("warning");
    expect(expiryTone(4)).toBe("neutral");
  });
});

describe("expiryBadgeLabel", () => {
  it("describes expired items", () => {
    expect(expiryBadgeLabel("2026-11-28", today)).toBe("Expired 2 days ago");
    expect(expiryBadgeLabel("2026-11-29", today)).toBe("Expired yesterday");
  });

  it("describes today, tomorrow and this week", () => {
    expect(expiryBadgeLabel("2026-11-30", today)).toBe("Expires today");
    expect(expiryBadgeLabel("2026-12-01", today)).toBe("Expires tomorrow");
    expect(expiryBadgeLabel("2026-12-03", today)).toBe("in 3 days");
    expect(expiryBadgeLabel("2026-12-07", today)).toBe("in 7 days");
  });

  it("shows the date after a week, with the year if it's not this year", () => {
    expect(expiryBadgeLabel("2026-12-14", today, "en-US")).toBe("Dec 14");
    expect(expiryBadgeLabel("2027-01-03", today, "en-US")).toBe("Jan 3, 2027");
  });
});

describe("groupByExpiry", () => {
  const items = [
    { id: "a", expiryDate: "2026-11-25" },
    { id: "b", expiryDate: "2026-11-30" },
    { id: "c", expiryDate: "2026-12-02" },
    { id: "d", expiryDate: "2026-12-07" },
    { id: "e", expiryDate: "2026-12-08" },
    { id: "f", expiryDate: "2027-02-01" },
  ];

  it("groups in display order and hides empty groups", () => {
    const groups = groupByExpiry(items, today);
    expect(groups.map((g) => [g.key, g.items.map((i) => i.id)])).toEqual([
      ["expired", ["a"]],
      ["today", ["b"]],
      ["this-week", ["c", "d"]],
      ["later", ["e", "f"]],
    ]);
    expect(groups.map((g) => g.label)).toEqual(["Expired", "Today", "This week", "Later"]);
  });

  it("moves items between groups as 'today' changes", () => {
    const groups = groupByExpiry(items, "2026-12-01");
    expect(groups.find((g) => g.key === "tomorrow")?.items.map((i) => i.id)).toEqual(["c"]);
    expect(groups.find((g) => g.key === "this-week")?.items.map((i) => i.id)).toEqual([
      "d",
      "e",
    ]);
  });

  it("returns nothing for no items", () => {
    expect(groupByExpiry([], today)).toEqual([]);
  });
});
