// Pure logic for the /inventory views: URL params, search escaping, grouping
// and the summary line. No React, no database: unit-tested directly and
// usable from both the server page and the client list.
//
// URL: /inventory?view=expiring|location|category&loc=fridge|freezer|pantry&q=milk
// Defaults (expiring, all locations, no search) are left out of the URL.

import { daysUntilExpiry } from "./expiry-status";
import type { CalendarDate } from "./expiry";

export type StorageLocation = "fridge" | "freezer" | "pantry";
export type InventoryViewKind = "expiring" | "location" | "category";

export const INVENTORY_VIEWS: { value: InventoryViewKind; label: string }[] = [
  { value: "expiring", label: "Expiring soon" },
  { value: "location", label: "By location" },
  { value: "category", label: "By category" },
];

export const LOCATION_ORDER: StorageLocation[] = ["fridge", "freezer", "pantry"];

const LOCATION_LABELS: Record<StorageLocation, string> = {
  fridge: "Fridge",
  freezer: "Freezer",
  pantry: "Pantry",
};

export const MAX_SEARCH_LENGTH = 100;

export type InventoryParams = {
  view: InventoryViewKind;
  /** null = all locations. */
  loc: StorageLocation | null;
  /** Trimmed search text; "" = no search. */
  q: string;
};

type RawParams = Record<string, string | string[] | undefined>;

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

/** Reads ?view, ?loc and ?q. Anything missing or invalid falls back to the default. */
export function parseInventoryParams(raw: RawParams): InventoryParams {
  const view = first(raw.view);
  const loc = first(raw.loc);
  return {
    view: view === "location" || view === "category" ? view : "expiring",
    loc: (LOCATION_ORDER as string[]).includes(loc) ? (loc as StorageLocation) : null,
    q: first(raw.q).trim().slice(0, MAX_SEARCH_LENGTH),
  };
}

/** The /inventory URL for these params, leaving out defaults ("/inventory" for all defaults). */
export function inventoryHref(params: InventoryParams): string {
  const search = new URLSearchParams();
  if (params.view !== "expiring") search.set("view", params.view);
  if (params.loc) search.set("loc", params.loc);
  const q = params.q.trim();
  if (q) search.set("q", q);
  const query = search.toString();
  return query ? `/inventory?${query}` : "/inventory";
}

/**
 * Escapes LIKE/ILIKE wildcards so user input matches literally: `%` and `_`
 * would otherwise match anything, and `\` is Postgres's default escape
 * character. Use as `ilike(column, `%${escapeLike(q)}%`)`.
 */
export function escapeLike(input: string): string {
  return input.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

type Searchable = { name: string; categoryName: string };

/**
 * The search rule, the same one the database query applies (ILIKE '%q%' on
 * the item name or the category name): a case-insensitive substring match,
 * with every character (including % and _) matched literally. "" matches all.
 * Used on the client for items that arrive over realtime.
 */
export function matchesSearch(item: Searchable, q: string): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  return (
    item.name.toLowerCase().includes(needle) ||
    item.categoryName.toLowerCase().includes(needle)
  );
}

/** The search and the location filter together. loc null = all locations. */
export function filterItems<T extends Searchable & { location: StorageLocation }>(
  items: T[],
  { q, loc }: { q: string; loc: StorageLocation | null },
): T[] {
  return items.filter((item) => (!loc || item.location === loc) && matchesSearch(item, q));
}

/** Items per location, for the location chips. */
export function countByLocation(
  items: { location: StorageLocation }[],
): Record<StorageLocation, number> {
  const counts: Record<StorageLocation, number> = { fridge: 0, freezer: 0, pantry: 0 };
  for (const item of items) counts[item.location]++;
  return counts;
}

type Sortable = { expiryDate: CalendarDate; name: string };

/** Soonest expiry first, then by name. Returns a new array. */
export function sortByExpiry<T extends Sortable>(items: T[]): T[] {
  return [...items].sort(
    (a, b) =>
      (a.expiryDate < b.expiryDate ? -1 : a.expiryDate > b.expiryDate ? 1 : 0) ||
      a.name.localeCompare(b.name),
  );
}

export type Section<T> = { key: string; label: string; items: T[] };

/** Fridge, Freezer, Pantry sections (empty ones left out), sorted by expiry inside. */
export function groupByLocation<T extends Sortable & { location: StorageLocation }>(
  items: T[],
): Section<T>[] {
  return LOCATION_ORDER.map((loc) => ({
    key: loc,
    label: LOCATION_LABELS[loc],
    items: sortByExpiry(items.filter((item) => item.location === loc)),
  })).filter((section) => section.items.length > 0);
}

/**
 * One section per category, in the given category order (pass categories
 * sorted by sort_order), sorted by expiry inside. Empty sections are left out.
 * Items whose category isn't in the list go in a last "Other" section.
 */
export function groupByCategory<T extends Sortable & { categorySlug: string }>(
  items: T[],
  categories: { slug: string; name: string }[],
): Section<T>[] {
  const known = new Set(categories.map((c) => c.slug));
  const sections = categories.map((c) => ({
    key: c.slug,
    label: c.name,
    items: sortByExpiry(items.filter((item) => item.categorySlug === c.slug)),
  }));
  const unknown = items.filter((item) => !known.has(item.categorySlug));
  if (unknown.length > 0) {
    sections.push({ key: "__unknown", label: "Other", items: sortByExpiry(unknown) });
  }
  return sections.filter((section) => section.items.length > 0);
}

/** Counts for the summary line: "12 items · 3 expiring in the next 3 days · 1 expired". */
export function summarizeItems(
  items: { expiryDate: CalendarDate }[],
  today: CalendarDate,
  soonDays = 3,
): { total: number; expiringSoon: number; expired: number } {
  let expiringSoon = 0;
  let expired = 0;
  for (const item of items) {
    const days = daysUntilExpiry(item.expiryDate, today);
    if (days < 0) expired++;
    else if (days <= soonDays) expiringSoon++;
  }
  return { total: items.length, expiringSoon, expired };
}
