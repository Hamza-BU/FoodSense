import { describe, expect, it } from "vitest";

import { readyTime, shortItemName, urgentLine, usageLine } from "./recipe-text";
import type { MatchedItem } from "./score";

const m = (itemName: string, daysLeft: number): MatchedItem => ({
  itemId: itemName,
  itemName,
  ingredient: itemName.toLowerCase(),
  daysLeft,
  weight: 1,
});

describe("recipe card text", () => {
  it("names the urgent items with when they expire", () => {
    expect(urgentLine([m("Great Value 2% milk", 0), m("Baby spinach", 1), m("Rice", 30)])).toBe(
      "Uses 2 items expiring soon: Milk (today), Baby spinach (tomorrow)",
    );
    expect(urgentLine([m("Eggs", 3)])).toBe("Uses 1 item expiring soon: Eggs (in 3 days)");
    expect(urgentLine([m("Rice", 30)])).toBeNull();
  });

  it("shortens long lists", () => {
    const line = urgentLine([m("Milk", 0), m("Eggs", 1), m("Spinach", 1), m("Bananas", 2), m("Okra", 3)]);
    expect(line).toBe("Uses 5 items expiring soon: Milk (today), Eggs (tomorrow), Spinach (tomorrow) and 2 more");
  });

  it("summarises usage and ready time", () => {
    expect(usageLine(5, 2)).toBe("Uses 5 of your items · missing 2");
    expect(usageLine(1, 0)).toBe("Uses 1 of your items · nothing missing");
    expect(readyTime(45)).toBe("45 min");
    expect(readyTime(90)).toBe("1 h 30 min");
    expect(readyTime(120)).toBe("2 h");
  });

  it("makes short item names", () => {
    expect(shortItemName("Organic bananas 3 lb bag")).toBe("Bananas");
    expect(shortItemName("!!!")).toBe("!!!");
  });
});
