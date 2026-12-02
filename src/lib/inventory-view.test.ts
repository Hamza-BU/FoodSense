import { describe, expect, it } from "vitest";

import {
  countByLocation,
  escapeLike,
  filterItems,
  matchesSearch,
  groupByCategory,
  groupByLocation,
  inventoryHref,
  parseInventoryParams,
  sortByExpiry,
  summarizeItems,
  type StorageLocation,
} from "./inventory-view";

type Item = {
  id: string;
  name: string;
  expiryDate: string;
  location: StorageLocation;
  categorySlug: string;
};

const item = (
  id: string,
  expiryDate: string,
  location: StorageLocation,
  categorySlug: string,
  name = id,
): Item => ({ id, name, expiryDate, location, categorySlug });

const items: Item[] = [
  item("milk", "2026-12-05", "fridge", "dairy"),
  item("peas", "2027-03-01", "freezer", "frozen-foods"),
  item("yogurt", "2026-12-01", "fridge", "dairy"),
  item("rice", "2027-06-01", "pantry", "dry-goods"),
  item("chicken", "2026-12-02", "freezer", "meat-poultry"),
];

describe("parseInventoryParams", () => {
  it("defaults to expiring soon, all locations, no search", () => {
    expect(parseInventoryParams({})).toEqual({ view: "expiring", loc: null, q: "" });
  });

  it("reads valid params and trims the search", () => {
    expect(parseInventoryParams({ view: "category", loc: "freezer", q: "  milk " })).toEqual({
      view: "category",
      loc: "freezer",
      q: "milk",
    });
  });

  it("ignores invalid values and uses the first of repeated params", () => {
    expect(parseInventoryParams({ view: "grid", loc: "garage" })).toEqual({
      view: "expiring",
      loc: null,
      q: "",
    });
    expect(parseInventoryParams({ view: ["location", "category"], q: ["a", "b"] })).toMatchObject({
      view: "location",
      q: "a",
    });
  });

  it("caps very long searches", () => {
    expect(parseInventoryParams({ q: "x".repeat(500) }).q).toHaveLength(100);
  });
});

describe("inventoryHref", () => {
  it("leaves defaults out of the URL", () => {
    expect(inventoryHref({ view: "expiring", loc: null, q: "" })).toBe("/inventory");
    expect(inventoryHref({ view: "expiring", loc: null, q: "   " })).toBe("/inventory");
  });

  it("round-trips with parseInventoryParams", () => {
    const params = { view: "location" as const, loc: "pantry" as const, q: "50% off & more" };
    const href = inventoryHref(params);
    expect(href).toBe("/inventory?view=location&loc=pantry&q=50%25+off+%26+more");
    const search = new URLSearchParams(href.split("?")[1]);
    expect(parseInventoryParams(Object.fromEntries(search))).toEqual(params);
  });
});

describe("escapeLike", () => {
  it("escapes the LIKE wildcards % and _", () => {
    expect(escapeLike("50%")).toBe("50\\%");
    expect(escapeLike("a_b")).toBe("a\\_b");
  });

  it("escapes the escape character itself", () => {
    expect(escapeLike("back\\slash")).toBe("back\\\\slash");
    expect(escapeLike("\\%")).toBe("\\\\\\%");
  });

  it("leaves normal text alone", () => {
    expect(escapeLike("Greek yogurt")).toBe("Greek yogurt");
    expect(escapeLike("")).toBe("");
  });
});

describe("sortByExpiry", () => {
  it("sorts by expiry, then name, without changing the input", () => {
    const input = [
      item("b", "2026-12-02", "fridge", "x"),
      item("a", "2026-12-02", "fridge", "x"),
      item("c", "2026-12-01", "fridge", "x"),
    ];
    expect(sortByExpiry(input).map((i) => i.id)).toEqual(["c", "a", "b"]);
    expect(input.map((i) => i.id)).toEqual(["b", "a", "c"]);
  });
});

describe("groupByLocation", () => {
  it("returns Fridge, Freezer, Pantry in that order, sorted by expiry inside", () => {
    const sections = groupByLocation(items);
    expect(sections.map((s) => [s.label, s.items.map((i) => i.id)])).toEqual([
      ["Fridge", ["yogurt", "milk"]],
      ["Freezer", ["chicken", "peas"]],
      ["Pantry", ["rice"]],
    ]);
  });

  it("leaves out empty locations", () => {
    const sections = groupByLocation(items.filter((i) => i.location !== "freezer"));
    expect(sections.map((s) => s.key)).toEqual(["fridge", "pantry"]);
  });
});

describe("groupByCategory", () => {
  const categories = [
    { slug: "meat-poultry", name: "Raw meat & poultry" },
    { slug: "dairy", name: "Dairy" },
    { slug: "leftovers", name: "Leftovers" },
    { slug: "frozen-foods", name: "Frozen foods" },
    { slug: "dry-goods", name: "Dry goods & grains" },
  ];

  it("follows the category order given, not alphabetical or expiry order", () => {
    const sections = groupByCategory(items, categories);
    expect(sections.map((s) => s.label)).toEqual([
      "Raw meat & poultry",
      "Dairy",
      "Frozen foods",
      "Dry goods & grains",
    ]);
  });

  it("sorts by expiry inside each category and hides empty ones", () => {
    const sections = groupByCategory(items, categories);
    expect(sections.find((s) => s.key === "dairy")?.items.map((i) => i.id)).toEqual([
      "yogurt",
      "milk",
    ]);
    expect(sections.find((s) => s.key === "leftovers")).toBeUndefined();
  });

  it("puts items with an unknown category in a last 'Other' section", () => {
    const sections = groupByCategory(
      [...items, item("mystery", "2026-12-03", "fridge", "gone")],
      categories,
    );
    expect(sections.at(-1)).toMatchObject({ label: "Other" });
    expect(sections.at(-1)?.items.map((i) => i.id)).toEqual(["mystery"]);
  });
});

describe("summarizeItems", () => {
  it("counts items expiring in the next 3 days and expired ones separately", () => {
    const today = "2026-11-30";
    expect(
      summarizeItems(
        [
          { expiryDate: "2026-11-29" }, // expired
          { expiryDate: "2026-11-30" }, // today
          { expiryDate: "2026-12-03" }, // in 3 days
          { expiryDate: "2026-12-04" }, // in 4 days
        ],
        today,
      ),
    ).toEqual({ total: 4, expiringSoon: 2, expired: 1 });
  });
});

describe("matchesSearch / filterItems / countByLocation", () => {
  const items: { name: string; categoryName: string; location: StorageLocation }[] = [
    { name: "Milk", categoryName: "Dairy", location: "fridge" },
    { name: "Peas", categoryName: "Frozen", location: "freezer" },
    { name: "100% juice", categoryName: "Drinks", location: "fridge" },
    { name: "Rice", categoryName: "Grains_pasta", location: "pantry" },
  ];

  it("matches the item or category name, case-insensitively", () => {
    expect(matchesSearch(items[0], "MIL")).toBe(true);
    expect(matchesSearch(items[0], "dairy")).toBe(true);
    expect(matchesSearch(items[0], "  milk  ")).toBe(true);
    expect(matchesSearch(items[0], "bread")).toBe(false);
    expect(matchesSearch(items[0], "")).toBe(true);
  });

  it("matches % and _ literally, like the escaped ILIKE on the server", () => {
    expect(matchesSearch(items[2], "100%")).toBe(true);
    expect(matchesSearch(items[0], "%")).toBe(false);
    expect(matchesSearch(items[3], "s_p")).toBe(true);
    expect(matchesSearch(items[0], "_")).toBe(false);
  });

  it("filters by search and location together", () => {
    expect(filterItems(items, { q: "", loc: null })).toEqual(items);
    expect(filterItems(items, { q: "", loc: "fridge" }).map((i) => i.name)).toEqual([
      "Milk",
      "100% juice",
    ]);
    expect(filterItems(items, { q: "juice", loc: "fridge" }).map((i) => i.name)).toEqual([
      "100% juice",
    ]);
    expect(filterItems(items, { q: "juice", loc: "pantry" })).toEqual([]);
  });

  it("counts items per location", () => {
    expect(countByLocation(items)).toEqual({ fridge: 2, freezer: 1, pantry: 1 });
    expect(countByLocation([])).toEqual({ fridge: 0, freezer: 0, pantry: 0 });
  });
});
