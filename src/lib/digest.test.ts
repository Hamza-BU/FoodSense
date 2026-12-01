import { describe, expect, it } from "vitest";

import {
  buildDigestMessage,
  buildDigestPayload,
  digestBannerText,
  digestItemCount,
  isNotifyHour,
  isValidTimeZone,
  localHour,
  localTodayAndTomorrow,
  type DigestItemRow,
  type DigestPayload,
} from "./digest";

const at = (iso: string) => new Date(iso);

describe("isNotifyHour", () => {
  // 2026-12-01 23:00 UTC = 18:00 in New York (EST, UTC-5).
  const instant = at("2026-12-01T23:00:00Z");

  it("matches the user's local hour, not UTC", () => {
    expect(isNotifyHour(instant, { timeZone: "America/New_York", notifyHour: 18 })).toBe(true);
    expect(isNotifyHour(instant, { timeZone: "UTC", notifyHour: 18 })).toBe(false);
    expect(isNotifyHour(instant, { timeZone: "UTC", notifyHour: 23 })).toBe(true);
  });

  it("handles positive offsets and half-hour zones", () => {
    // 23:00 UTC = 08:00 next day in Tokyo, 04:30 in Kolkata.
    expect(isNotifyHour(instant, { timeZone: "Asia/Tokyo", notifyHour: 8 })).toBe(true);
    expect(isNotifyHour(instant, { timeZone: "Asia/Kolkata", notifyHour: 4 })).toBe(true);
    expect(isNotifyHour(at("2026-12-01T12:30:00Z"), { timeZone: "Asia/Kolkata", notifyHour: 18 })).toBe(true);
  });

  it("matches anywhere within the hour", () => {
    expect(
      isNotifyHour(at("2026-12-01T23:59:59Z"), { timeZone: "America/New_York", notifyHour: 18 }),
    ).toBe(true);
    expect(
      isNotifyHour(at("2026-12-02T00:00:00Z"), { timeZone: "America/New_York", notifyHour: 18 }),
    ).toBe(false);
  });

  it("follows daylight saving time", () => {
    // New York: EDT (UTC-4) in summer, EST (UTC-5) in winter.
    const user = { timeZone: "America/New_York", notifyHour: 18 };
    expect(isNotifyHour(at("2026-07-01T22:00:00Z"), user)).toBe(true);
    expect(isNotifyHour(at("2026-07-01T23:00:00Z"), user)).toBe(false);
    // DST starts 2026-03-08 at 02:00 local: 18:00 that evening is EDT.
    expect(isNotifyHour(at("2026-03-08T22:00:00Z"), user)).toBe(true);
    // The day before, still EST.
    expect(isNotifyHour(at("2026-03-07T23:00:00Z"), user)).toBe(true);
    expect(isNotifyHour(at("2026-03-07T22:00:00Z"), user)).toBe(false);
  });

  it("midnight is hour 0, never 24", () => {
    expect(localHour(at("2026-12-01T00:15:00Z"), "UTC")).toBe(0);
    expect(isNotifyHour(at("2026-12-01T00:15:00Z"), { timeZone: "UTC", notifyHour: 0 })).toBe(true);
  });

  it("never matches an unknown timezone", () => {
    expect(isValidTimeZone("Mars/Olympus_Mons")).toBe(false);
    expect(isValidTimeZone("")).toBe(false);
    expect(localHour(instant, "Mars/Olympus_Mons")).toBeNull();
    expect(isNotifyHour(instant, { timeZone: "Mars/Olympus_Mons", notifyHour: 18 })).toBe(false);
  });
});

describe("localTodayAndTomorrow", () => {
  it("uses the user's date, which can differ from UTC's", () => {
    const instant = at("2026-12-01T23:00:00Z");
    expect(localTodayAndTomorrow(instant, "UTC")).toEqual({
      today: "2026-12-01",
      tomorrow: "2026-12-02",
    });
    expect(localTodayAndTomorrow(instant, "Asia/Tokyo")).toEqual({
      today: "2026-12-02",
      tomorrow: "2026-12-03",
    });
    expect(localTodayAndTomorrow(at("2026-12-01T03:00:00Z"), "America/Los_Angeles")).toEqual({
      today: "2026-11-30",
      tomorrow: "2026-12-01",
    });
  });

  it("rolls over months, years and leap days", () => {
    expect(localTodayAndTomorrow(at("2026-12-31T20:00:00Z"), "UTC").tomorrow).toBe("2027-01-01");
    expect(localTodayAndTomorrow(at("2028-02-28T12:00:00Z"), "UTC").tomorrow).toBe("2028-02-29");
  });

  it("is right on a DST change day", () => {
    // 2026-03-08 is 23 hours long in New York; 23:30 local is 03:30 UTC next day.
    expect(localTodayAndTomorrow(at("2026-03-09T03:30:00Z"), "America/New_York")).toEqual({
      today: "2026-03-08",
      tomorrow: "2026-03-09",
    });
  });

  it("throws for an unknown timezone", () => {
    expect(() => localTodayAndTomorrow(at("2026-12-01T00:00:00Z"), "Nope/Nowhere")).toThrow();
  });
});

const row = (
  name: string,
  expiryDate: string,
  householdId = "h1",
  householdName = "Home",
): DigestItemRow => ({ name, expiryDate, location: "fridge", householdId, householdName });

describe("buildDigestPayload", () => {
  it("groups by household (by name) and sorts items by expiry, then name", () => {
    const payload = buildDigestPayload([
      row("Yogurt", "2026-12-02", "h2", "Office"),
      row("Spinach", "2026-12-02"),
      row("Milk", "2026-12-01"),
      row("Bread", "2026-12-02"),
    ]);
    expect(payload.households.map((h) => h.name)).toEqual(["Home", "Office"]);
    expect(payload.households[0].items.map((i) => i.name)).toEqual(["Milk", "Bread", "Spinach"]);
    expect(payload.households[0].items[0]).toEqual({
      name: "Milk",
      location: "fridge",
      expiryDate: "2026-12-01",
    });
    expect(digestItemCount(payload)).toBe(4);
  });
});

const payloadOf = (...households: [string, [string, string][]][]): DigestPayload => ({
  households: households.map(([name, items], i) => ({
    id: `h${i}`,
    name,
    items: items.map(([itemName, expiryDate]) => ({
      name: itemName,
      expiryDate,
      location: "fridge" as const,
    })),
  })),
});

describe("buildDigestMessage", () => {
  it("1 item", () => {
    expect(buildDigestMessage(payloadOf(["Home", [["Milk", "2026-12-01"]]]))).toBe(
      "1 item expires soon: Milk",
    );
  });

  it("2 items", () => {
    expect(
      buildDigestMessage(
        payloadOf([
          "Home",
          [
            ["Spinach", "2026-12-02"],
            ["Milk", "2026-12-01"],
          ],
        ]),
      ),
    ).toBe("2 items expire soon: Milk and Spinach");
  });

  it("many items: names the soonest two, then 'and N more'", () => {
    const payload = payloadOf([
      "Home",
      [
        ["Milk", "2026-12-01"],
        ["Spinach", "2026-12-01"],
        ["Eggs", "2026-12-02"],
      ],
    ]);
    expect(buildDigestMessage(payload)).toBe("3 items expire soon: Milk, Spinach and 1 more");

    payload.households[0].items.push(
      { name: "Ham", expiryDate: "2026-12-02", location: "fridge" },
      { name: "Kale", expiryDate: "2026-12-02", location: "fridge" },
    );
    expect(buildDigestMessage(payload)).toBe("5 items expire soon: Milk, Spinach and 3 more");
  });

  it("several households: counts everything and lists the soonest across them", () => {
    const payload = payloadOf(
      ["Home", [["Yogurt", "2026-12-02"]]],
      [
        "Office",
        [
          ["Sandwich", "2026-12-01"],
          ["Apple", "2026-12-02"],
        ],
      ],
    );
    expect(buildDigestMessage(payload)).toBe("3 items expire soon: Sandwich, Apple and 1 more");
    expect(
      buildDigestMessage(payloadOf(["Home", [["Milk", "2026-12-02"]]], ["Cabin", [["Eggs", "2026-12-01"]]])),
    ).toBe("2 items expire soon: Eggs and Milk");
  });
});

describe("digestBannerText", () => {
  it("matches the count", () => {
    expect(digestBannerText(1)).toBe("1 item expires soon. Use it first!");
    expect(digestBannerText(3)).toBe("3 items expire soon. Use them first!");
  });
});
