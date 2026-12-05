// Waste analytics for /insights: pure functions only (no database, safe in
// client code and tests). The data comes from item_events (used, partly_used,
// wasted), loaded by src/lib/insights-server.ts for the active household.
//
// - Weeks start on Monday and are taken in the user's own timezone: an event
//   late on Sunday night counts in that week, even if it's Monday in UTC.
// - Values are ESTIMATES: the event's own price_cents (wasted events already
//   carry estimateWasteCents), else the category's average price, scaled to the
//   share of the item. With no price at all an event still counts as an item,
//   but its value is left out: never a made-up $0.
// - "Items" are distinct items (item_id), so using a carton of milk in three
//   goes counts as one item used, not three.
// - Undone actions don't count: undo deletes the event row (undoInTx).

import {
  addDays,
  dateInTimeZone,
  formatCalendarDate,
  type CalendarDate,
} from "./expiry";
import { estimateWasteCents, roundQuantity } from "./item-math";

// ---------------------------------------------------------------------------
// Range (?range=4w|8w|all)

export type InsightRange = "4w" | "8w" | "all";

export const INSIGHT_RANGES: { value: InsightRange; label: string }[] = [
  { value: "4w", label: "4 weeks" },
  { value: "8w", label: "8 weeks" },
  { value: "all", label: "All time" },
];

export const DEFAULT_INSIGHT_RANGE: InsightRange = "8w";

const RANGE_WEEKS: Record<Exclude<InsightRange, "all">, number> = { "4w": 4, "8w": 8 };

/** "All time" spanning more weeks than this is charted per month instead. */
export const MAX_WEEK_BARS = 12;

/** Reads ?range. Anything missing or invalid is the default (8 weeks). */
export function parseInsightRange(raw: string | string[] | undefined): InsightRange {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return value === "4w" || value === "8w" || value === "all" ? value : DEFAULT_INSIGHT_RANGE;
}

/** The /insights URL for a range, leaving out the default. */
export function insightsHref(range: InsightRange): string {
  return range === DEFAULT_INSIGHT_RANGE ? "/insights" : `/insights?range=${range}`;
}

/** "the last 8 weeks", "all time": for sentences. */
export function rangePhrase(range: InsightRange): string {
  return range === "all" ? "all time" : `the last ${RANGE_WEEKS[range]} weeks`;
}

// ---------------------------------------------------------------------------
// Calendar weeks and months

/** The Monday on or before `date`. */
export function weekStart(date: CalendarDate): CalendarDate {
  const dayOfWeek = new Date(`${date}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(date, -((dayOfWeek + 6) % 7));
}

/** The first day of `date`'s month. */
export function monthStart(date: CalendarDate): CalendarDate {
  return `${date.slice(0, 7)}-01`;
}

function nextMonth(date: CalendarDate): CalendarDate {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  return month === 12
    ? `${year + 1}-01-01`
    : `${year}-${String(month + 1).padStart(2, "0")}-01`;
}

/** Every Monday from `from`'s week to `to`'s week, both included: no gaps. */
export function weekStartsBetween(from: CalendarDate, to: CalendarDate): CalendarDate[] {
  const weeks: CalendarDate[] = [];
  for (let week = weekStart(from); week <= to; week = addDays(week, 7)) weeks.push(week);
  return weeks;
}

/** Every month start from `from`'s month to `to`'s month, both included. */
export function monthStartsBetween(from: CalendarDate, to: CalendarDate): CalendarDate[] {
  const months: CalendarDate[] = [];
  for (let month = monthStart(from); month <= to; month = nextMonth(month)) months.push(month);
  return months;
}

/** "Nov 24": a week label. */
export function weekLabel(week: CalendarDate): string {
  return formatCalendarDate(week, { month: "short", day: "numeric" }, "en-US");
}

/** "Nov", or "Nov 2025" when the chart spans more than one year. */
export function monthLabel(month: CalendarDate, withYear: boolean): string {
  return formatCalendarDate(
    month,
    withYear ? { month: "short", year: "numeric" } : { month: "short" },
    "en-US",
  );
}

/** First day of the selected range: the Monday N-1 weeks before this week (null = all time). */
export function rangeStartDate(range: InsightRange, today: CalendarDate): CalendarDate | null {
  if (range === "all") return null;
  return addDays(weekStart(today), -7 * (RANGE_WEEKS[range] - 1));
}

/**
 * The instant to load events from (created_at >= it), or null for all time.
 * A day early in UTC so every timezone's local Monday is covered (offsets are
 * at most 14 hours); the exact cut is made on local dates by buildInsights().
 */
export function rangeQueryStart(range: InsightRange, today: CalendarDate): Date | null {
  const start = rangeStartDate(range, today);
  return start === null ? null : new Date(`${addDays(start, -1)}T00:00:00Z`);
}

// ---------------------------------------------------------------------------
// Events and their value

export type InsightEventType = "used" | "partly_used" | "wasted";

export type InsightEvent = {
  id: string;
  /** Null when the item was deleted later (the event keeps its snapshot). */
  itemId: string | null;
  type: InsightEventType;
  itemName: string;
  categorySlug: string;
  /** Null if the category no longer exists. */
  categoryName: string | null;
  /** The amount this event is about (all that was left, some, or the wasted part). */
  quantity: number;
  /** The event's own value estimate, if it has one. */
  priceCents: number | null;
  categoryAvgPriceCents: number | null;
  /** The item's quantity when it was added (its "added" event), to scale the category average. */
  addedQuantity: number | null;
  createdAt: Date;
};

/**
 * Estimated value of an event, in cents, or null when it can't be estimated.
 * Its own price_cents if set; otherwise the category's average price for one
 * item, scaled to the share of the item this event was about, the same way
 * estimateWasteCents() does. Without the item's starting quantity the share is
 * only known for "used" (all that was left, treated as the whole item);
 * partial events then have no value rather than a guessed one.
 */
export function eventValueCents(event: InsightEvent): number | null {
  if (event.priceCents !== null) return event.priceCents;
  const avg = event.categoryAvgPriceCents;
  if (avg === null) return null;

  const whole = event.addedQuantity;
  const amount = whole === null ? 0 : roundQuantity(Math.min(event.quantity, whole));
  if (whole !== null && amount > 0) {
    return estimateWasteCents({
      quantity: whole,
      amount,
      priceCents: null,
      categoryAvgPriceCents: avg,
    });
  }
  return event.type === "used" ? avg : null;
}

/** How many items, and their total estimated value. */
export type Tally = {
  items: number;
  /** Sum of the values that are known; null when none is. */
  cents: number | null;
  /** Events whose value couldn't be estimated (counted in items, not in cents). */
  unvalued: number;
};

const itemKey = (event: InsightEvent) => event.itemId ?? `event:${event.id}`;

export function tally(events: InsightEvent[]): Tally {
  const items = new Set<string>();
  let cents: number | null = null;
  let unvalued = 0;
  for (const event of events) {
    items.add(itemKey(event));
    const value = eventValueCents(event);
    if (value === null) unvalued += 1;
    else cents = (cents ?? 0) + value;
  }
  return { items: items.size, cents, unvalued };
}

const isWaste = (event: InsightEvent) => event.type === "wasted";
const isUse = (event: InsightEvent) => event.type !== "wasted";

/** Share of items used rather than wasted (0-1), or null when there's nothing to compare. */
export function usedRate(used: Tally, wasted: Tally): number | null {
  const total = used.items + wasted.items;
  return total === 0 ? null : used.items / total;
}

// ---------------------------------------------------------------------------
// Money

const wholeDollars = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});
const withCents = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

/** "$14", "$4.50": no decimals from $10 up. */
export function formatMoney(cents: number): string {
  const dollars = cents / 100;
  return (Math.abs(dollars) >= 10 ? wholeDollars : withCents).format(dollars);
}

/** "~$14": a value that's an estimate. */
export function formatEstimate(cents: number): string {
  return `~${formatMoney(cents)}`;
}

export function pluralItems(count: number): string {
  return `${count} ${count === 1 ? "item" : "items"}`;
}

// ---------------------------------------------------------------------------
// Week over week

export type WeekChange = {
  /** Whether waste went up, down or stayed the same. Up is bad. */
  direction: "up" | "down" | "same";
  text: string;
};

/**
 * Waste this week compared with last week: in dollars when both weeks'
 * values are known, else in items.
 */
export function weekChange(current: Tally, previous: Tally): WeekChange {
  if (current.items === 0 && previous.items === 0) {
    return { direction: "same", text: "No waste this week or last week" };
  }
  const known = (t: Tally) => t.items === 0 || (t.cents !== null && t.unvalued === 0);
  if (known(current) && known(previous)) {
    const diff = (current.cents ?? 0) - (previous.cents ?? 0);
    if (diff === 0) return { direction: "same", text: "Same as last week" };
    return {
      direction: diff > 0 ? "up" : "down",
      text: `${diff > 0 ? "Up" : "Down"} ${formatEstimate(Math.abs(diff))} from last week`,
    };
  }
  const diff = current.items - previous.items;
  if (diff === 0) return { direction: "same", text: "Same number of items as last week" };
  return {
    direction: diff > 0 ? "up" : "down",
    text: `${diff > 0 ? "Up" : "Down"} ${pluralItems(Math.abs(diff))} from last week`,
  };
}

// ---------------------------------------------------------------------------
// Top categories and repeated items

export type CategoryWaste = {
  slug: string;
  name: string;
  items: number;
  cents: number | null;
  /** Bar length, 0-1, relative to the top category (by value, else by items). */
  share: number;
};

function titleFromSlug(slug: string): string {
  const words = slug.replace(/-/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The categories with the most waste, by estimated value, then items. */
export function topWastedCategories(events: InsightEvent[], limit = 5): CategoryWaste[] {
  const groups = new Map<string, { name: string; events: InsightEvent[] }>();
  for (const event of events.filter(isWaste)) {
    const group = groups.get(event.categorySlug) ?? {
      name: event.categoryName ?? titleFromSlug(event.categorySlug),
      events: [],
    };
    group.events.push(event);
    groups.set(event.categorySlug, group);
  }
  const rows = [...groups].map(([slug, group]) => {
    const t = tally(group.events);
    return { slug, name: group.name, items: t.items, cents: t.cents };
  });
  rows.sort(
    (a, b) =>
      (b.cents ?? 0) - (a.cents ?? 0) || b.items - a.items || a.name.localeCompare(b.name),
  );
  const top = rows.slice(0, limit);
  const byMoney = top.some((row) => (row.cents ?? 0) > 0);
  const metric = (row: (typeof top)[number]) => (byMoney ? (row.cents ?? 0) : row.items);
  const max = Math.max(0, ...top.map(metric));
  return top.map((row) => ({ ...row, share: max > 0 ? metric(row) / max : 0 }));
}

export type RepeatedItem = { name: string; times: number; tip: string };

/** A gentle, practical tip for food that keeps getting thrown away. */
export function wasteTip(categorySlug: string): string {
  switch (categorySlug) {
    case "bread-bakery":
      return "Freeze half when you buy it";
    case "leafy-greens":
    case "fruit":
    case "vegetables":
      return "Buy less at a time, or use it early in the week";
    case "dairy":
    case "cheese":
      return "Try a smaller size";
    case "leftovers":
      return "Cook a little less, or freeze a portion";
    default:
      return "Buy less, or freeze it sooner";
  }
}

const normalizeName = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * Items (by name, case and spacing ignored) wasted more than once: each
 * distinct item counts once, so wasting a bag in two goes is one time.
 */
export function repeatedWastedItems(events: InsightEvent[], limit = 5): RepeatedItem[] {
  const groups = new Map<string, InsightEvent[]>();
  for (const event of events.filter(isWaste)) {
    const key = normalizeName(event.itemName);
    groups.set(key, [...(groups.get(key) ?? []), event]);
  }
  const rows: RepeatedItem[] = [];
  for (const group of groups.values()) {
    const times = new Set(group.map(itemKey)).size;
    if (times < 2) continue;
    // The most recent event's spelling and category.
    const latest = group.reduce((a, b) => (b.createdAt > a.createdAt ? b : a));
    rows.push({ name: latest.itemName.trim(), times, tip: wasteTip(latest.categorySlug) });
  }
  rows.sort((a, b) => b.times - a.times || a.name.localeCompare(b.name));
  return rows.slice(0, limit);
}

// ---------------------------------------------------------------------------
// The whole dashboard

export type ChartBucket = {
  /** First day of the week (Monday) or month. */
  start: CalendarDate;
  label: string;
  usedItems: number;
  wastedItems: number;
  /** Known wasted value; 0 when none (see wastedUnvalued). */
  wastedCents: number;
  /** Wasted events with no value estimate. */
  wastedUnvalued: number;
};

export type Insights = {
  range: InsightRange;
  granularity: "week" | "month";
  thisWeek: { used: Tally; wasted: Tally };
  lastWeek: { used: Tally; wasted: Tally };
  change: WeekChange;
  /** Totals for the selected range. */
  totals: { used: Tally; wasted: Tally; usedRate: number | null };
  buckets: ChartBucket[];
  topCategories: CategoryWaste[];
  repeated: RepeatedItem[];
};

/**
 * Everything /insights shows, from the household's used / partly_used /
 * wasted events (at least the selected range, plus this and last week).
 * `today` and the weeks are in `timeZone` (the user's).
 */
export function buildInsights({
  events,
  today,
  timeZone,
  range,
}: {
  events: InsightEvent[];
  today: CalendarDate;
  timeZone: string;
  range: InsightRange;
}): Insights {
  const dated = events
    .map((event) => ({ event, date: dateInTimeZone(event.createdAt, timeZone) }))
    // An event "after today" can only be clock skew; leave it out.
    .filter(({ date }) => date <= today);

  const thisWeekStart = weekStart(today);
  const lastWeekStart = addDays(thisWeekStart, -7);
  const between = (from: CalendarDate, to: CalendarDate) =>
    dated.filter(({ date }) => date >= from && date < to).map(({ event }) => event);
  const thisWeekEvents = between(thisWeekStart, addDays(thisWeekStart, 7));
  const lastWeekEvents = between(lastWeekStart, thisWeekStart);

  const earliest = dated.reduce<CalendarDate>((min, { date }) => (date < min ? date : min), today);
  const start = rangeStartDate(range, today) ?? weekStart(earliest);
  const inRange = dated.filter(({ date }) => date >= start);
  const rangeEvents = inRange.map(({ event }) => event);

  const weeks = weekStartsBetween(start, today);
  const granularity = range === "all" && weeks.length > MAX_WEEK_BARS ? "month" : "week";
  const starts = granularity === "week" ? weeks : monthStartsBetween(start, today);
  const spansYears = starts[0].slice(0, 4) !== today.slice(0, 4);
  const bucketOf = granularity === "week" ? weekStart : monthStart;

  const byBucket = new Map<CalendarDate, InsightEvent[]>(starts.map((s) => [s, []]));
  for (const { event, date } of inRange) byBucket.get(bucketOf(date))?.push(event);

  const buckets = starts.map((bucketStart): ChartBucket => {
    const bucketEvents = byBucket.get(bucketStart) ?? [];
    const wasted = tally(bucketEvents.filter(isWaste));
    return {
      start: bucketStart,
      label: granularity === "week" ? weekLabel(bucketStart) : monthLabel(bucketStart, spansYears),
      usedItems: tally(bucketEvents.filter(isUse)).items,
      wastedItems: wasted.items,
      wastedCents: wasted.cents ?? 0,
      wastedUnvalued: wasted.unvalued,
    };
  });

  const thisWeek = { used: tally(thisWeekEvents.filter(isUse)), wasted: tally(thisWeekEvents.filter(isWaste)) };
  const lastWeek = { used: tally(lastWeekEvents.filter(isUse)), wasted: tally(lastWeekEvents.filter(isWaste)) };
  const used = tally(rangeEvents.filter(isUse));
  const wasted = tally(rangeEvents.filter(isWaste));

  return {
    range,
    granularity,
    thisWeek,
    lastWeek,
    change: weekChange(thisWeek.wasted, lastWeek.wasted),
    totals: { used, wasted, usedRate: usedRate(used, wasted) },
    buckets,
    topCategories: topWastedCategories(rangeEvents),
    repeated: repeatedWastedItems(rangeEvents),
  };
}

// ---------------------------------------------------------------------------
// Text summaries (under each chart, for screen readers and everyone)

function wasteAmount(t: Tally): string {
  if (t.items === 0) return "nothing";
  return t.cents !== null ? formatEstimate(t.cents) : pluralItems(t.items);
}

/** "You wasted ~$14 this week, down from ~$22." */
export function wasteSummary(insights: Insights): string {
  const { thisWeek, lastWeek, change } = insights;
  const now = thisWeek.wasted;
  const before = lastWeek.wasted;
  const first =
    now.items === 0
      ? "Nothing wasted this week"
      : `You wasted ${wasteAmount(now)} this week`;
  const comparison =
    before.items === 0 && now.items === 0
      ? ""
      : change.direction === "same"
        ? ", the same as last week"
        : `, ${change.direction} from ${wasteAmount(before)} last week`;
  const total = insights.totals.wasted;
  const overall =
    total.items === 0
      ? `No waste in ${rangePhrase(insights.range)}.`
      : `In ${rangePhrase(insights.range)}: ${pluralItems(total.items)} wasted${
          total.cents !== null ? `, ${formatEstimate(total.cents)}` : ""
        }.`;
  return `${first}${comparison}. ${overall}`;
}

/** "In the last 8 weeks you used 41 items and wasted 9: 82% used." */
export function usedVsWastedSummary(insights: Insights): string {
  const { used, wasted, usedRate: rate } = insights.totals;
  if (rate === null) return `Nothing marked as used or wasted in ${rangePhrase(insights.range)}.`;
  return `In ${rangePhrase(insights.range)} you used ${pluralItems(used.items)} and wasted ${
    wasted.items
  }: ${Math.round(rate * 100)}% used.`;
}
