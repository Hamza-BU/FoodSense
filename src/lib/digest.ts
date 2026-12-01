// The daily expiry digest: pure functions, safe to use anywhere (server,
// client, tests). The job that builds and stores digests is in
// src/inngest/functions/expiry-check.ts; the database work is in
// src/lib/digest-server.ts.
//
// Push and email will reuse buildDigestMessage(), so every channel says the
// same thing.

import { addDays, dateInTimeZone, type CalendarDate, type Location } from "./expiry";

export const DEFAULT_TIME_ZONE = "UTC";
export const DEFAULT_NOTIFY_HOUR = 18;

/** How many item names a message lists before "and N more". */
const MAX_NAMED_ITEMS = 2;

// ---------------------------------------------------------------------------
// Timezones

/** True for an IANA timezone name this runtime knows ("America/New_York", "UTC"). */
export function isValidTimeZone(timeZone: string): boolean {
  if (!timeZone || timeZone.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** The hour (0-23) at instant `at` in a timezone, or null for an unknown timezone. */
export function localHour(at: Date, timeZone: string): number | null {
  if (!isValidTimeZone(timeZone)) return null;
  const hour = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    hourCycle: "h23",
  })
    .formatToParts(at)
    .find((part) => part.type === "hour")?.value;
  return hour === undefined ? null : Number(hour) % 24;
}

/**
 * Is it the user's notify hour right now? E.g. notifyHour 18 = any time from
 * 18:00 to 18:59 local time. An unknown timezone never matches.
 */
export function isNotifyHour(
  at: Date,
  { timeZone, notifyHour }: { timeZone: string; notifyHour: number },
): boolean {
  return localHour(at, timeZone) === notifyHour;
}

/** The user's local "today" and "tomorrow" at instant `at`. Throws for an unknown timezone. */
export function localTodayAndTomorrow(
  at: Date,
  timeZone: string,
): { today: CalendarDate; tomorrow: CalendarDate } {
  const today = dateInTimeZone(at, timeZone);
  return { today, tomorrow: addDays(today, 1) };
}

// ---------------------------------------------------------------------------
// Digest payload (stored in notification_digests.payload)

export type DigestItem = {
  name: string;
  location: Location;
  expiryDate: CalendarDate;
};

export type DigestHousehold = {
  id: string;
  name: string;
  items: DigestItem[];
};

export type DigestPayload = {
  households: DigestHousehold[];
};

export type DigestItemRow = DigestItem & {
  householdId: string;
  householdName: string;
};

/**
 * Groups item rows by household. Households are sorted by name and items by
 * expiry date, then name.
 */
export function buildDigestPayload(rows: DigestItemRow[]): DigestPayload {
  const byId = new Map<string, DigestHousehold>();
  for (const { householdId, householdName, ...item } of rows) {
    let household = byId.get(householdId);
    if (!household) {
      household = { id: householdId, name: householdName, items: [] };
      byId.set(householdId, household);
    }
    household.items.push(item);
  }
  const households = [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
  for (const household of households) household.items.sort(compareItems);
  return { households };
}

export function digestItemCount(payload: DigestPayload): number {
  return payload.households.reduce((sum, h) => sum + h.items.length, 0);
}

function compareItems(a: DigestItem, b: DigestItem): number {
  if (a.expiryDate !== b.expiryDate) return a.expiryDate < b.expiryDate ? -1 : 1;
  return a.name.localeCompare(b.name);
}

// ---------------------------------------------------------------------------
// Messages

function itemsPhrase(count: number): string {
  return count === 1 ? "1 item expires" : `${count} items expire`;
}

/**
 * The notification text, e.g. "3 items expire soon: Milk, Spinach and 1 more".
 * Items from every household are listed together, soonest first. Shared by
 * every channel (the log for now; push and email later).
 */
export function buildDigestMessage(payload: DigestPayload): string {
  const items = payload.households.flatMap((h) => h.items).sort(compareItems);
  const count = items.length;
  if (count === 0) return "Nothing expires soon.";

  const named = items.slice(0, MAX_NAMED_ITEMS).map((item) => item.name);
  const rest = count - named.length;
  const list =
    rest > 0
      ? `${named.join(", ")} and ${rest} more`
      : named.length === 2
        ? `${named[0]} and ${named[1]}`
        : named[0];
  return `${itemsPhrase(count)} soon: ${list}`;
}

/** The in-app banner on /inventory, e.g. "3 items expire soon. Use them first!" */
export function digestBannerText(itemCount: number): string {
  return `${itemsPhrase(itemCount)} soon. Use ${itemCount === 1 ? "it" : "them"} first!`;
}
