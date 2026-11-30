// How close an item is to expiring, for the inventory list and the add form.
// Pure: every function takes `today` as a parameter. Callers in the browser
// pass the device's local date (see useToday), never the server's UTC date.

import { daysBetween, formatCalendarDate, type CalendarDate } from "./expiry";

export type ExpiryGroup = "expired" | "today" | "tomorrow" | "this-week" | "later";
export type ExpiryTone = "danger" | "warning" | "neutral";

export const EXPIRY_GROUPS: { key: ExpiryGroup; label: string }[] = [
  { key: "expired", label: "Expired" },
  { key: "today", label: "Today" },
  { key: "tomorrow", label: "Tomorrow" },
  { key: "this-week", label: "This week" },
  { key: "later", label: "Later" },
];

/** Days from today until the expiry date: 0 = expires today, negative = expired. */
export function daysUntilExpiry(expiryDate: CalendarDate, today: CalendarDate): number {
  return daysBetween(today, expiryDate);
}

/** "This week" means 2 to 7 days away; 8 or more is "Later". */
export function expiryGroup(days: number): ExpiryGroup {
  if (days < 0) return "expired";
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days <= 7) return "this-week";
  return "later";
}

/** Red for expired or today, amber for 1-3 days, neutral after that. */
export function expiryTone(days: number): ExpiryTone {
  if (days <= 0) return "danger";
  if (days <= 3) return "warning";
  return "neutral";
}

/** "today", "tomorrow", "in 3 days", "yesterday", "2 days ago". */
export function relativeDays(days: number): string {
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  return days > 0 ? `in ${days} days` : `${-days} days ago`;
}

/**
 * Badge text: "Expired 2 days ago", "Expired yesterday", "Expires today",
 * "Expires tomorrow", "in 3 days" (up to a week), then the date ("Dec 14",
 * with the year if it isn't this year).
 */
export function expiryBadgeLabel(
  expiryDate: CalendarDate,
  today: CalendarDate,
  locale?: string,
): string {
  const days = daysUntilExpiry(expiryDate, today);
  if (days < 0) return `Expired ${relativeDays(days)}`;
  if (days <= 1) return `Expires ${relativeDays(days)}`;
  if (days <= 7) return relativeDays(days);
  const sameYear = expiryDate.slice(0, 4) === today.slice(0, 4);
  return formatCalendarDate(
    expiryDate,
    { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) },
    locale,
  );
}

/**
 * Splits items into the expiry groups, in display order, leaving out empty
 * groups. Items keep their order within a group (pass them sorted by expiry).
 */
export function groupByExpiry<T extends { expiryDate: CalendarDate }>(
  items: T[],
  today: CalendarDate,
): { key: ExpiryGroup; label: string; items: T[] }[] {
  const buckets = new Map<ExpiryGroup, T[]>();
  for (const item of items) {
    const key = expiryGroup(daysUntilExpiry(item.expiryDate, today));
    const bucket = buckets.get(key);
    if (bucket) bucket.push(item);
    else buckets.set(key, [item]);
  }
  return EXPIRY_GROUPS.filter((g) => buckets.has(g.key)).map((g) => ({
    ...g,
    items: buckets.get(g.key) ?? [],
  }));
}
