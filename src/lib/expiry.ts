// Expiry prediction: pure functions, safe to use anywhere (server, client,
// tests). The database lookup (getShelfLifeDays) is in ./expiry-server.ts,
// because the db client is server-only.
//
// Dates are calendar dates, "YYYY-MM-DD" strings, never Date objects or
// timestamps. Arithmetic is done in UTC on midnight values, so a day is always
// 24 hours and the result can't shift because of the machine's timezone or a
// daylight-saving change. Plain string comparison orders these dates correctly.

export type CalendarDate = string; // "YYYY-MM-DD"
export type Location = "fridge" | "freezer" | "pantry";
export type PredictedSource = "predicted" | "printed";

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

// Used when a (category, location) pair has no shelf_life_rules row. Chosen to
// be safe rather than accurate: short enough that an unknown item gets flagged
// early instead of being eaten after it's gone off.
export const FALLBACK_SHELF_LIFE_DAYS: Record<Location, number> = {
  fridge: 3,
  freezer: 90,
  pantry: 30,
};

/** Parses "YYYY-MM-DD" to a UTC-midnight timestamp. Throws on invalid dates like 2025-02-30. */
function toUtcMs(date: CalendarDate): number {
  const match = DATE_PATTERN.exec(date);
  if (!match) throw new Error(`Invalid date "${date}": expected YYYY-MM-DD`);
  const [, y, m, d] = match;
  const ms = Date.UTC(Number(y), Number(m) - 1, Number(d));
  if (fromUtcMs(ms) !== date) throw new Error(`Invalid date "${date}": no such day`);
  return ms;
}

function fromUtcMs(ms: number): CalendarDate {
  return new Date(ms).toISOString().slice(0, 10);
}

function assertDays(days: number): void {
  if (!Number.isInteger(days) || days < 0) {
    throw new Error(`Invalid shelf life "${days}": expected a whole number of days >= 0`);
  }
}

export function isCalendarDate(value: string): boolean {
  try {
    toUtcMs(value);
    return true;
  } catch {
    return false;
  }
}

/** date + days, handling month/year ends and leap years. */
export function addDays(date: CalendarDate, days: number): CalendarDate {
  return fromUtcMs(toUtcMs(date) + days * MS_PER_DAY);
}

/** The earlier of two dates. */
export function minDate(a: CalendarDate, b: CalendarDate): CalendarDate {
  toUtcMs(a);
  toUtcMs(b);
  return a <= b ? a : b;
}

/**
 * Today's calendar date in a timezone (an IANA name like "Europe/London").
 * Pass the user's timezone: on the server, the default is the server's (UTC on
 * Vercel), which can be a day off from the user's.
 */
export function today(timeZone?: string): CalendarDate {
  // en-CA formats dates as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

/**
 * The expiry date for a new item. A printed date (from the pack) always wins;
 * otherwise it's purchaseDate + days, where days comes from shelf_life_rules
 * for the item's category and location.
 */
export function predictExpiryDate({
  purchaseDate,
  days,
  printedDate,
}: {
  purchaseDate: CalendarDate;
  days: number;
  printedDate?: CalendarDate | null;
}): { expiryDate: CalendarDate; expirySource: PredictedSource } {
  if (printedDate) {
    toUtcMs(printedDate);
    return { expiryDate: printedDate, expirySource: "printed" };
  }
  assertDays(days);
  return { expiryDate: addDays(purchaseDate, days), expirySource: "predicted" };
}

/**
 * The new expiry date when an item moves from one location to another.
 *
 * - Into the freezer: freezing pauses spoilage, so the clock restarts:
 *   today + the freezer rule's days. Exception: if the item has already
 *   expired, it keeps its old date. Freezing doesn't make spoiled food safe.
 * - Out of the freezer (or between fridge and pantry): today + the new
 *   location's days, but never later than the current expiry. Thawed food
 *   spoils at least as fast as fresh, and moving an item must never make it
 *   look fresher than it was. A thawed item gets the short fridge life
 *   (e.g. 2 days for raw meat), not the months it had left in the freezer.
 * - Same location: nothing changes.
 *
 * `newLocationDays` is the shelf_life_rules days for the item's category in
 * the `to` location (so for a move into the freezer, the freezer rule).
 * If the old date is kept, the old expirySource is kept too; otherwise the
 * new date is "predicted".
 */
export function expiryAfterMove<S extends string>({
  from,
  to,
  currentExpiryDate,
  currentExpirySource,
  newLocationDays,
  today: todayDate,
}: {
  from: Location;
  to: Location;
  currentExpiryDate: CalendarDate;
  currentExpirySource: S;
  newLocationDays: number;
  today: CalendarDate;
}): { expiryDate: CalendarDate; expirySource: S | "predicted" } {
  toUtcMs(currentExpiryDate);
  assertDays(newLocationDays);
  const unchanged = { expiryDate: currentExpiryDate, expirySource: currentExpirySource };

  if (from === to) return unchanged;

  const restarted = addDays(todayDate, newLocationDays);

  if (to === "freezer") {
    if (currentExpiryDate < todayDate) return unchanged;
    return { expiryDate: restarted, expirySource: "predicted" };
  }

  if (restarted >= currentExpiryDate) return unchanged;
  return { expiryDate: restarted, expirySource: "predicted" };
}
