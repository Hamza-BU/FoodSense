import { describe, expect, it } from "vitest";

import type { InventoryListItem } from "./inventory";
import {
  applyChange,
  changeFromBroadcast,
  DELETED_VERSION,
  describeChange,
  summarizeChanges,
  liveListFrom,
  optimisticChange,
  parseItemBroadcast,
  parseItemRow,
  replayChanges,
  type ItemBroadcast,
  type ItemRow,
  type NameLookups,
} from "./inventory-live";

const HOUSEHOLD = "11111111-1111-4111-8111-111111111111";
const SAM = "22222222-2222-4222-8222-222222222222";

const names: NameLookups = {
  categories: { dairy: "Dairy", produce: "Produce" },
  people: { [SAM]: "Sam" },
};

function row(overrides: Partial<ItemRow> = {}): ItemRow {
  return {
    id: "item-1",
    household_id: HOUSEHOLD,
    version: 1,
    status: "active",
    name: "Milk",
    category_slug: "dairy",
    quantity: 2,
    unit: "l",
    location: "fridge",
    purchase_date: "2026-12-01",
    expiry_date: "2026-12-08",
    expiry_source: "predicted",
    predicted_days: 7,
    owner_id: null,
    updated_by: SAM,
    ...overrides,
  };
}

function item(overrides: Partial<InventoryListItem> = {}): InventoryListItem {
  return {
    id: "item-1",
    version: 1,
    name: "Milk",
    quantity: 2,
    unit: "l",
    location: "fridge",
    purchaseDate: "2026-12-01",
    expiryDate: "2026-12-08",
    expirySource: "predicted",
    predictedDays: 7,
    categorySlug: "dairy",
    categoryName: "Dairy",
    ownerName: null,
    ...overrides,
  };
}

const insert = (r: ItemRow): ItemBroadcast => ({ operation: "INSERT", record: r, oldRecord: null });
const update = (before: ItemRow, after: ItemRow): ItemBroadcast => ({
  operation: "UPDATE",
  record: after,
  oldRecord: before,
});
const remove = (r: ItemRow): ItemBroadcast => ({ operation: "DELETE", record: null, oldRecord: r });

describe("parseItemBroadcast", () => {
  it("parses a broadcast_changes payload", () => {
    const payload = {
      operation: "UPDATE",
      table: "inventory_items",
      schema: "public",
      record: { ...row({ version: 2 }), created_at: "2026-12-01T10:00:00Z" },
      old_record: row(),
      id: "message-id",
    };
    expect(parseItemBroadcast(payload)).toEqual(update(row(), row({ version: 2 })));
  });

  it("parses inserts and deletes", () => {
    expect(
      parseItemBroadcast({ operation: "INSERT", table: "inventory_items", record: row(), old_record: null }),
    ).toEqual(insert(row()));
    expect(
      parseItemBroadcast({ operation: "DELETE", table: "inventory_items", record: null, old_record: row() }),
    ).toEqual(remove(row()));
  });

  it("rejects other tables, unknown operations and malformed rows", () => {
    expect(parseItemBroadcast({ operation: "INSERT", table: "products", record: row() })).toBeNull();
    expect(parseItemBroadcast({ operation: "TRUNCATE", table: "inventory_items" })).toBeNull();
    expect(
      parseItemBroadcast({ operation: "INSERT", table: "inventory_items", record: { id: "x" } }),
    ).toBeNull();
    expect(parseItemBroadcast(null)).toBeNull();
  });

  it("accepts a numeric string quantity and rejects bad values", () => {
    expect(parseItemRow({ ...row(), quantity: "1.5" })?.quantity).toBe(1.5);
    expect(parseItemRow({ ...row(), quantity: "lots" })).toBeNull();
    // predicted_days: optional (rows from before the column), integer or null.
    expect(parseItemRow({ ...row(), predicted_days: undefined })?.predicted_days).toBeNull();
    expect(parseItemRow({ ...row(), predicted_days: 4 })?.predicted_days).toBe(4);
    expect(parseItemRow({ ...row(), predicted_days: "4" })).toBeNull();
    expect(parseItemRow({ ...row(), location: "garage" })).toBeNull();
    expect(parseItemRow({ ...row(), expiry_date: "2026-13-40" })).toBeNull();
    expect(parseItemRow({ ...row(), version: 1.5 })).toBeNull();
  });
});

describe("changeFromBroadcast", () => {
  it("maps an active row to a list item with names", () => {
    const change = changeFromBroadcast(insert(row({ owner_id: SAM })), names);
    expect(change).toEqual({ id: "item-1", version: 1, item: item({ ownerName: "Sam" }) });
  });

  it("uses fallbacks for unknown categories and owners", () => {
    const change = changeFromBroadcast(
      insert(row({ category_slug: "new-cat", owner_id: "someone-else" })),
      names,
    );
    expect(change.item?.categoryName).toBe("new-cat");
    expect(change.item?.ownerName).toBe("Unnamed member");
  });

  it("treats used/wasted items as gone", () => {
    const change = changeFromBroadcast(update(row(), row({ version: 2, status: "used" })), names);
    expect(change).toEqual({ id: "item-1", version: 2, item: null });
  });

  it("gives deletes the highest version", () => {
    expect(changeFromBroadcast(remove(row({ version: 4 })), names)).toEqual({
      id: "item-1",
      version: DELETED_VERSION,
      item: null,
    });
  });
});

describe("applyChange", () => {
  const eggs = item({ id: "item-2", name: "Eggs", expiryDate: "2026-12-03", version: 3 });

  it("inserts a new item in expiry order", () => {
    const list = liveListFrom([item()]);
    const next = applyChange(list, { id: eggs.id, version: 3, item: eggs }, "");
    expect(next.items.map((i) => i.name)).toEqual(["Eggs", "Milk"]);
    expect(next.versions).toEqual({ "item-1": 1, "item-2": 3 });
  });

  it("replaces an updated item", () => {
    const list = liveListFrom([item(), eggs]);
    const moved = item({ version: 2, location: "freezer", expiryDate: "2027-03-01" });
    const next = applyChange(list, { id: "item-1", version: 2, item: moved }, "");
    expect(next.items).toEqual([eggs, moved]);
  });

  it("removes an item that's gone", () => {
    const list = liveListFrom([item(), eggs]);
    const next = applyChange(list, { id: "item-1", version: 2, item: null }, "");
    expect(next.items).toEqual([eggs]);
  });

  it("ignores a version older than or equal to the one we have (same list returned)", () => {
    const list = liveListFrom([item({ version: 5 })]);
    expect(applyChange(list, { id: "item-1", version: 5, item: item({ quantity: 9 }) }, "")).toBe(list);
    expect(applyChange(list, { id: "item-1", version: 4, item: null }, "")).toBe(list);
  });

  it("ignores out-of-order events for items no longer in the list", () => {
    let list = liveListFrom([]);
    list = applyChange(list, { id: "item-1", version: 2, item: null }, ""); // used (v2)
    list = applyChange(list, { id: "item-1", version: 1, item: item() }, ""); // late insert (v1)
    expect(list.items).toEqual([]);
  });

  it("never brings a deleted item back", () => {
    let list = liveListFrom([item()]);
    list = applyChange(list, { id: "item-1", version: DELETED_VERSION, item: null }, "");
    list = applyChange(list, { id: "item-1", version: 7, item: item({ version: 7 }) }, "");
    expect(list.items).toEqual([]);
  });

  it("applies the search: non-matching items are left out or removed", () => {
    const list = liveListFrom([item()]);
    const renamed = item({ version: 2, name: "Oat drink", categoryName: "Drinks" });
    expect(applyChange(list, { id: "item-1", version: 2, item: renamed }, "milk").items).toEqual([]);
    expect(applyChange(list, { id: eggs.id, version: 3, item: eggs }, "milk").items).toEqual([
      item(),
    ]);
    // Matches on the category name too.
    expect(applyChange(list, { id: eggs.id, version: 3, item: eggs }, "dair").items).toHaveLength(2);
  });

  it("dedupes the realtime echo of an optimistic change", () => {
    const base = liveListFrom([item()]);
    const optimistic = optimisticChange(item(), { kind: "partly_used", amount: 0.5 });
    const shownBefore = applyChange(base, optimistic, "");
    // The echo arrives with the same version: applying the optimistic change
    // on top of it changes nothing.
    const echoed = applyChange(base, { id: "item-1", version: 2, item: item({ version: 2, quantity: 1.5 }) }, "");
    expect(applyChange(echoed, optimistic, "")).toBe(echoed);
    expect(echoed.items).toEqual(shownBefore.items);
  });
});

describe("replayChanges", () => {
  it("re-applies newer recent changes on a fresh server list and skips stale ones", () => {
    const server = [item({ version: 2 }), item({ id: "item-2", name: "Eggs", version: 1 })];
    const recent = [
      { id: "item-1", version: 2, item: item({ version: 2 }) }, // already in the server list
      { id: "item-2", version: 2, item: null }, // committed after the server render
      { id: "item-3", version: 1, item: item({ id: "item-3", name: "Butter" }) },
    ];
    const list = replayChanges(server, recent, "");
    expect(list.items.map((i) => i.name)).toEqual(["Butter", "Milk"]);
  });
});

describe("optimisticChange", () => {
  it("removes an item used or wasted in full", () => {
    expect(optimisticChange(item(), { kind: "used" })).toEqual({ id: "item-1", version: 2, item: null });
    expect(optimisticChange(item(), { kind: "wasted", amount: "all" }).item).toBeNull();
  });

  it("reduces the quantity for some, and removes the item when nothing is left", () => {
    expect(optimisticChange(item(), { kind: "partly_used", amount: 0.5 }).item?.quantity).toBe(1.5);
    expect(optimisticChange(item(), { kind: "wasted", amount: 2 }).item).toBeNull();
  });

  it("shows nothing for an invalid amount (the server will reject it)", () => {
    expect(optimisticChange(item(), { kind: "partly_used", amount: 5 })).toEqual({
      id: "item-1",
      version: 1,
      item: item(),
    });
  });

  it("moves with the previewed expiry", () => {
    const change = optimisticChange(item(), {
      kind: "moved",
      location: "freezer",
      today: "2026-12-01",
      expiryDate: "2027-03-01",
      expirySource: "predicted",
    });
    expect(change.item).toEqual(
      item({ version: 2, location: "freezer", expiryDate: "2027-03-01" }),
    );
  });

  it("deletes for good", () => {
    expect(optimisticChange(item(), { kind: "deleted" }).version).toBe(DELETED_VERSION);
  });
});

describe("describeChange", () => {
  it("describes each kind of change", () => {
    const before = row();
    expect(describeChange(insert(before), "Sam")).toBe("Sam added Milk");
    expect(describeChange(remove(before), "Sam")).toBe("Sam deleted Milk");
    expect(describeChange(update(before, row({ status: "used" })), "Sam")).toBe(
      "Sam marked Milk as used",
    );
    expect(describeChange(update(before, row({ status: "wasted" })), "Sam")).toBe(
      "Sam marked Milk as wasted",
    );
    expect(describeChange(update(row({ status: "used" }), before), "Sam")).toBe("Sam put Milk back");
    expect(describeChange(update(before, row({ location: "freezer" })), "Sam")).toBe(
      "Sam moved Milk to the freezer",
    );
    expect(describeChange(update(before, row({ quantity: 1 })), "Sam")).toBe("Sam took some Milk");
    expect(describeChange(update(before, row({ name: "Whole milk" })), "Sam")).toBe(
      "Sam edited Whole milk",
    );
  });
});

describe("summarizeChanges", () => {
  const added = (name: string, id: string) => insert(row({ id, name }));

  it("reads like describeChange for a single change", () => {
    expect(summarizeChanges([insert(row())], "Sam")).toEqual({ message: "Sam added Milk" });
  });

  it("turns a burst of adds (a receipt) into one toast", () => {
    const changes = ["Milk", "Eggs", "Bread", "Bananas", "Yogurt"].map((name, i) => added(name, `id-${i}`));
    expect(summarizeChanges(changes, "Sam")).toEqual({
      message: "Sam added 5 items",
      description: "Milk, Eggs, Bread and 2 more",
    });
  });

  it("summarizes deletes and mixed changes", () => {
    expect(summarizeChanges([remove(row({ id: "a" })), remove(row({ id: "b", name: "Eggs" }))], "Sam")).toEqual({
      message: "Sam deleted 2 items",
      description: "Milk, Eggs",
    });
    expect(
      summarizeChanges([insert(row({ id: "a" })), update(row(), row({ status: "used" }))], "Sam").message,
    ).toBe("Sam made 2 changes");
  });

  it("says 'used N items' for a recipe cooked with several items (all or some)", () => {
    const changes = [
      update(row({ id: "a" }), row({ id: "a", status: "used" })),
      update(row({ id: "b", name: "Eggs", quantity: 12 }), row({ id: "b", name: "Eggs", quantity: 9 })),
    ];
    expect(summarizeChanges(changes, "Sam")).toEqual({ message: "Sam used 2 items", description: "Milk, Eggs" });
  });
});
