// Pure logic for the live /inventory list: realtime changes from other
// members and optimistic updates for our own actions. No React, no Supabase:
// unit-tested directly (inventory-live.test.ts).
//
// The list is a LiveList: the items currently shown (active, matching the
// search; every location) plus the highest `version` seen per item id. A
// change only applies if its version is newer than that, so out-of-order or
// repeated events (including the realtime echo of our own optimistic change)
// never flicker. Deleted items get DELETED_VERSION, so nothing brings them back.

import { ITEM_UNITS, type ItemUnit } from "@/db/constants";
import type { ExpirySource, StorageLocation } from "@/db/schema";

import { isCalendarDate, type CalendarDate } from "./expiry";
import type { InventoryListItem } from "./inventory";
import { matchesSearch, sortByExpiry } from "./inventory-view";
import { isValidAmount, takeAmount } from "./item-math";

// ------------------------------------------------------- broadcast payloads

/** An inventory_items row as the realtime trigger sends it (column names, JSON values). */
export type ItemRow = {
  id: string;
  household_id: string;
  version: number;
  status: "active" | "used" | "wasted";
  name: string;
  category_slug: string;
  quantity: number;
  unit: ItemUnit;
  location: StorageLocation;
  purchase_date: CalendarDate;
  expiry_date: CalendarDate;
  expiry_source: ExpirySource;
  predicted_days: number | null;
  owner_id: string | null;
  /** Who made the change (for a delete: who deleted it). Null if unknown. */
  updated_by: string | null;
};

/** One realtime.broadcast_changes() message about inventory_items. */
export type ItemBroadcast =
  | { operation: "INSERT"; record: ItemRow; oldRecord: null }
  | { operation: "UPDATE"; record: ItemRow; oldRecord: ItemRow }
  | { operation: "DELETE"; record: null; oldRecord: ItemRow };

const STATUSES = ["active", "used", "wasted"] as const;
const LOCATIONS = ["fridge", "freezer", "pantry"] as const;
const SOURCES = ["predicted", "printed", "manual"] as const;

function isOneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === "string" && (values as readonly string[]).includes(value);
}

function isDate(value: unknown): value is CalendarDate {
  return typeof value === "string" && isCalendarDate(value);
}

function isNullableString(value: unknown): value is string | null {
  return value === null || value === undefined || typeof value === "string";
}

/** Validates a row from a broadcast. Anything malformed → null (ignored). */
export function parseItemRow(raw: unknown): ItemRow | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  // numeric columns arrive as JSON numbers; accept a numeric string too.
  const quantity = typeof r.quantity === "string" ? Number(r.quantity) : r.quantity;
  if (
    typeof r.id !== "string" ||
    typeof r.household_id !== "string" ||
    typeof r.version !== "number" ||
    !Number.isInteger(r.version) ||
    typeof r.name !== "string" ||
    typeof r.category_slug !== "string" ||
    typeof quantity !== "number" ||
    !Number.isFinite(quantity) ||
    !isOneOf(STATUSES, r.status) ||
    !isOneOf(ITEM_UNITS, r.unit) ||
    !isOneOf(LOCATIONS, r.location) ||
    !isOneOf(SOURCES, r.expiry_source) ||
    !isDate(r.purchase_date) ||
    !isDate(r.expiry_date) ||
    !(r.predicted_days === null || r.predicted_days === undefined || Number.isInteger(r.predicted_days)) ||
    !isNullableString(r.owner_id) ||
    !isNullableString(r.updated_by)
  ) {
    return null;
  }
  return {
    id: r.id,
    household_id: r.household_id,
    version: r.version,
    status: r.status,
    name: r.name,
    category_slug: r.category_slug,
    quantity,
    unit: r.unit,
    location: r.location,
    purchase_date: r.purchase_date,
    expiry_date: r.expiry_date,
    expiry_source: r.expiry_source,
    predicted_days: typeof r.predicted_days === "number" ? r.predicted_days : null,
    owner_id: r.owner_id ?? null,
    updated_by: r.updated_by ?? null,
  };
}

/**
 * Parses the payload of a broadcast_changes message:
 * { operation, table, schema, record, old_record }. Null if it isn't a valid
 * inventory_items change.
 */
export function parseItemBroadcast(payload: unknown): ItemBroadcast | null {
  if (typeof payload !== "object" || payload === null) return null;
  const p = payload as Record<string, unknown>;
  if (p.table !== "inventory_items") return null;
  switch (p.operation) {
    case "INSERT": {
      const record = parseItemRow(p.record);
      return record ? { operation: "INSERT", record, oldRecord: null } : null;
    }
    case "UPDATE": {
      const record = parseItemRow(p.record);
      const oldRecord = parseItemRow(p.old_record);
      return record && oldRecord ? { operation: "UPDATE", record, oldRecord } : null;
    }
    case "DELETE": {
      const oldRecord = parseItemRow(p.old_record);
      return oldRecord ? { operation: "DELETE", record: null, oldRecord } : null;
    }
    default:
      return null;
  }
}

/** The row the broadcast is about (the new one, or the deleted one). */
export function broadcastRow(change: ItemBroadcast): ItemRow {
  return change.record ?? change.oldRecord;
}

// ------------------------------------------------------------- list changes

/** What happened to one item, in list terms. */
export type ItemChange = {
  id: string;
  /** The item's version after the change; DELETED_VERSION for a delete. */
  version: number;
  /** The item as it is now, or null if it's no longer active (used, wasted, deleted). */
  item: InventoryListItem | null;
};

export const DELETED_VERSION = Number.MAX_SAFE_INTEGER;

/** Display names the rows don't carry. */
export type NameLookups = {
  /** Category slug → name. */
  categories: Record<string, string>;
  /** User id → display name (household members). */
  people: Record<string, string | null>;
};

export function toListItem(row: ItemRow, names: NameLookups): InventoryListItem {
  return {
    id: row.id,
    version: row.version,
    name: row.name,
    quantity: row.quantity,
    unit: row.unit,
    location: row.location,
    purchaseDate: row.purchase_date,
    expiryDate: row.expiry_date,
    expirySource: row.expiry_source,
    predictedDays: row.predicted_days,
    categorySlug: row.category_slug,
    categoryName: names.categories[row.category_slug] ?? row.category_slug,
    // Same fallback as the server query (getActiveItems).
    ownerName: row.owner_id ? (names.people[row.owner_id] ?? "Unnamed member") : null,
  };
}

export function changeFromBroadcast(change: ItemBroadcast, names: NameLookups): ItemChange {
  if (change.operation === "DELETE") {
    return { id: change.oldRecord.id, version: DELETED_VERSION, item: null };
  }
  const row = change.record;
  return {
    id: row.id,
    version: row.version,
    item: row.status === "active" ? toListItem(row, names) : null,
  };
}

/** The items on screen (before the location filter) and the newest version seen per id. */
export type LiveList = {
  items: InventoryListItem[];
  versions: Record<string, number>;
};

export function liveListFrom(items: InventoryListItem[]): LiveList {
  const versions: Record<string, number> = {};
  for (const item of items) versions[item.id] = item.version;
  return { items, versions };
}

/**
 * Applies one change. Ignored (the same list is returned) when its version
 * isn't newer than one already seen for that item. Otherwise the item is
 * replaced, added (if active and matching the search `q`) or removed, and the
 * list stays sorted by expiry.
 */
export function applyChange(list: LiveList, change: ItemChange, q: string): LiveList {
  if (change.version <= (list.versions[change.id] ?? 0)) return list;
  const versions = { ...list.versions, [change.id]: change.version };
  const others = list.items.filter((item) => item.id !== change.id);
  const items =
    change.item && matchesSearch(change.item, q) ? sortByExpiry([...others, change.item]) : others;
  return { items, versions };
}

/** A fresh server list with recent changes re-applied on top (stale ones are skipped). */
export function replayChanges(
  serverItems: InventoryListItem[],
  changes: ItemChange[],
  q: string,
): LiveList {
  return changes.reduce((list, change) => applyChange(list, change, q), liveListFrom(serverItems));
}

// ------------------------------------------------------ optimistic changes

/** An action on an item from the item sheet. */
export type ItemAction =
  | { kind: "used" }
  | { kind: "partly_used"; amount: number }
  | { kind: "wasted"; amount: number | "all" }
  | {
      kind: "moved";
      location: StorageLocation;
      /** The device's today, sent to the server. */
      today: CalendarDate;
      /** The client's preview (expiryAfterMove); only for display, the server recomputes it. */
      expiryDate: CalendarDate;
      expirySource: ExpirySource;
    }
  | { kind: "deleted" };

/**
 * What the action will do to the item, to show it straight away. Uses the
 * same maths as the server (takeAmount); the server's result replaces it when
 * it arrives (same version, so nothing changes twice).
 */
export function optimisticChange(item: InventoryListItem, action: ItemAction): ItemChange {
  const version = item.version + 1;
  switch (action.kind) {
    case "used":
      return { id: item.id, version, item: null };
    case "deleted":
      return { id: item.id, version: DELETED_VERSION, item: null };
    case "partly_used":
    case "wasted": {
      if (action.amount === "all") return { id: item.id, version, item: null };
      // Invalid amounts are rejected by the server; show nothing in the meantime.
      if (!isValidAmount(action.amount, item.quantity)) {
        return { id: item.id, version: item.version, item };
      }
      const { remainingQuantity, finished } = takeAmount({
        quantity: item.quantity,
        priceCents: null,
        amount: action.amount,
      });
      return {
        id: item.id,
        version,
        item: finished ? null : { ...item, version, quantity: remainingQuantity },
      };
    }
    case "moved":
      return {
        id: item.id,
        version,
        item: {
          ...item,
          version,
          location: action.location,
          expiryDate: action.expiryDate,
          expirySource: action.expirySource,
        },
      };
  }
}

// ------------------------------------------------------------------ toasts

/** "Sam marked Milk as used", for a change made by someone else. */
export function describeChange(change: ItemBroadcast, actor: string): string {
  const name = broadcastRow(change).name;
  if (change.operation === "INSERT") return `${actor} added ${name}`;
  if (change.operation === "DELETE") return `${actor} deleted ${name}`;

  const before = change.oldRecord;
  const after = change.record;
  if (before.status === "active" && after.status === "used") {
    return `${actor} marked ${name} as used`;
  }
  if (before.status === "active" && after.status === "wasted") {
    return `${actor} marked ${name} as wasted`;
  }
  if (before.status !== "active" && after.status === "active") {
    return `${actor} put ${name} back`;
  }
  if (after.location !== before.location) {
    return `${actor} moved ${name} to the ${after.location}`;
  }
  // Used some and wasted some look the same in the row.
  if (after.quantity < before.quantity && after.unit === before.unit) {
    return `${actor} took some ${name}`;
  }
  return `${actor} edited ${name}`;
}

/** Changes within this window from one person become one toast. */
export const TOAST_BATCH_MS = 1200;

/**
 * One toast for several changes by the same person (e.g. 12 items added from
 * a receipt): "Sam added 12 items", with the first few names as the
 * description. A single change reads like describeChange().
 */
export function summarizeChanges(
  changes: readonly ItemBroadcast[],
  actor: string,
): { message: string; description?: string } {
  if (changes.length === 1) return { message: describeChange(changes[0], actor) };

  const names = [...new Set(changes.map((c) => broadcastRow(c).name))];
  const shown = names.slice(0, 3).join(", ");
  const description = names.length > 3 ? `${shown} and ${names.length - 3} more` : shown;
  const n = changes.length;

  if (changes.every((c) => c.operation === "INSERT")) {
    return { message: `${actor} added ${n} items`, description };
  }
  if (changes.every((c) => c.operation === "DELETE")) {
    return { message: `${actor} deleted ${n} items`, description };
  }
  // Used all or some ("I cooked this"): used up, or less left in the same unit.
  const used = (c: ItemBroadcast) =>
    c.operation === "UPDATE" &&
    ((c.oldRecord.status === "active" && c.record.status === "used") ||
      (c.record.status === "active" &&
        c.record.unit === c.oldRecord.unit &&
        c.record.quantity < c.oldRecord.quantity));
  if (changes.every(used)) {
    return { message: `${actor} used ${n} items`, description };
  }
  return { message: `${actor} made ${n} changes`, description };
}
