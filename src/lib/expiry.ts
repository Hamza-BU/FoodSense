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

// Used only when a category has no shelf_life_rules rows at all (see
// resolveShelfLifeDays). Chosen to be safe rather than accurate: short enough
// that an unknown item gets flagged early instead of being eaten after it's
// gone off.
export const FALLBACK_SHELF_LIFE_DAYS: Record<Location, number> = {
  fridge: 3,
  freezer: 90,
  pantry: 30,
};

// Categories that go off quickly outside the right storage (fridge/freezer).
// If one of these is put somewhere it has no rule for (raw meat in the pantry,
// frozen food in the pantry), it's treated as expiring on the purchase date.
export const PERISHABLE_CATEGORIES: ReadonlySet<string> = new Set([
  "meat-poultry",
  "seafood",
  "dairy",
  "cheese",
  "eggs",
  "deli-cooked-meat",
  "leftovers",
  "leafy-greens",
  "frozen-foods",
]);

/** A category's shelf_life_rules days, by location. Missing = no rule. */
export type CategoryShelfLife = Partial<Record<Location, number>>;

/** Days per location for each category slug. Missing = no rule (see resolveShelfLifeDays). */
export type ShelfLifeTable = Record<string, CategoryShelfLife>;

export type ShelfLifeResolution = {
  days: number;
  /**
   * rule: a shelf_life_rules row for this category + location.
   * perishable: no rule, perishable category, so 0 days.
   * shortest: no rule, so the category's shortest rule anywhere.
   * fallback: the category has no rules at all, so FALLBACK_SHELF_LIFE_DAYS.
   */
  basis: "rule" | "perishable" | "shortest" | "fallback";
};

/**
 * How many days an item keeps. The single source of truth for this: the add
 * form's live preview and the server both call it, so they always agree.
 *
 * If there's no rule for this location, the location probably doesn't suit
 * the food (raw meat in the pantry). We don't block that, but we don't guess
 * generously either:
 * - perishable categories expire on the purchase date (0 days);
 * - others get the shortest shelf life the category has in any location.
 */
export function resolveShelfLifeDays({
  categorySlug,
  location,
  rules,
}: {
  categorySlug: string;
  location: Location;
  rules: CategoryShelfLife | undefined;
}): ShelfLifeResolution {
  const ruleDays = rules?.[location];
  if (ruleDays !== undefined) return { days: ruleDays, basis: "rule" };
  if (PERISHABLE_CATEGORIES.has(categorySlug)) return { days: 0, basis: "perishable" };
  const known = Object.values(rules ?? {}).filter((d): d is number => d !== undefined);
  if (known.length > 0) return { days: Math.min(...known), basis: "shortest" };
  return { days: FALLBACK_SHELF_LIFE_DAYS[location], basis: "fallback" };
}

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

/** Whole days from `from` to `to`: negative if `to` is earlier. */
export function daysBetween(from: CalendarDate, to: CalendarDate): number {
  return Math.round((toUtcMs(to) - toUtcMs(from)) / MS_PER_DAY);
}

/**
 * Formats a calendar date for display without shifting it into another day:
 * the date is treated as UTC midnight and formatted in UTC.
 */
export function formatCalendarDate(
  date: CalendarDate,
  options: Intl.DateTimeFormatOptions,
  locale?: string,
): string {
  return new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" }).format(
    new Date(toUtcMs(date)),
  );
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
  return dateInTimeZone(new Date(), timeZone);
}

/**
 * The calendar date at instant `at` in a timezone (an IANA name). Throws a
 * RangeError for an unknown timezone.
 */
export function dateInTimeZone(at: Date, timeZone?: string): CalendarDate {
  // en-CA formats dates as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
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

/**
 * The expiry after an item is edited. Shared by the edit form's preview and
 * the server, so they always agree:
 * - The user typed an expiry date (`manualExpiryDate`): use it, source "manual".
 *   Users can always override the expiry.
 * - Otherwise, if the category, location or purchase date changed, recompute
 *   it (purchase date + `days`), unless the date came from the pack
 *   ("printed"): a printed date stays.
 * - Otherwise nothing changes.
 *
 * `days` is resolveShelfLifeDays() for the NEW category and location.
 */
export function expiryAfterEdit<S extends string>({
  before,
  after,
  manualExpiryDate,
  days,
}: {
  before: {
    categorySlug: string;
    location: Location;
    purchaseDate: CalendarDate;
    expiryDate: CalendarDate;
    expirySource: S;
  };
  after: { categorySlug: string; location: Location; purchaseDate: CalendarDate };
  manualExpiryDate: CalendarDate | null;
  days: number;
}): {
  expiryDate: CalendarDate;
  expirySource: S | "predicted" | "manual";
  reason: "manual" | "recomputed" | "unchanged";
} {
  if (manualExpiryDate) {
    toUtcMs(manualExpiryDate);
    return { expiryDate: manualExpiryDate, expirySource: "manual", reason: "manual" };
  }
  const changed =
    before.categorySlug !== after.categorySlug ||
    before.location !== after.location ||
    before.purchaseDate !== after.purchaseDate;
  if (changed && before.expirySource !== "printed") {
    const { expiryDate } = predictExpiryDate({ purchaseDate: after.purchaseDate, days });
    return { expiryDate, expirySource: "predicted", reason: "recomputed" };
  }
  return { expiryDate: before.expiryDate, expirySource: before.expirySource, reason: "unchanged" };
}
