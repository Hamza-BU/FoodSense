// Adaptive expiry: pure logic, safe anywhere (server, client, tests).
//
// Every household starts from the base rules (shelf_life_rules, USDA
// FoodKeeper). As it finishes items, each finished item can teach us how long
// that category really keeps in that location FOR THIS HOUSEHOLD:
//
//   - wasted: it went bad after (waste date − purchase date) days. Strong.
//   - used after its predicted expiry: it lasted AT LEAST that long, so the
//     prediction was too short. A weaker, lower-bound signal.
//   - used on or before the predicted expiry: ignored. Eating yoghurt on day 2
//     says nothing about when it would have gone off; counting it would drag
//     every prediction shorter for households that simply eat fast.
//   - partly used: ignored (the rest is still in the fridge).
//
// adaptShelfLifeDays() blends those observations with the base rule. The
// database side (loading events, storing household_shelf_life) is in
// src/lib/adaptive-expiry-server.ts and the job in
// src/inngest/functions/shelf-life.ts.

import {
  daysBetween,
  dateInTimeZone,
  resolveShelfLifeDays,
  type CalendarDate,
  type CategoryShelfLife,
  type Location,
  type ShelfLifeResolution,
  type ShelfLifeTable,
} from "./expiry";

// ---------------------------------------------------------------------------
// Tuning (all in one place)

/** Observations needed before a household's days change at all. */
export const MIN_OBSERVATIONS = 3;
/** Only the most recent observations count (and only from LOOKBACK_DAYS). */
export const MAX_OBSERVATIONS = 20;
export const LOOKBACK_DAYS = 180;
/**
 * How many observations the base rule is "worth". With k = 3, three
 * observations move the result at most about halfway to what they say, so a
 * couple of odd items can't swing a prediction.
 */
export const PRIOR_WEIGHT = 3;
/** A wasted item is direct evidence of when food went bad. */
export const WASTED_WEIGHT = 1;
/**
 * "Lasted at least N days" counts half as much as a waste. Safety first: when
 * the two disagree, the result leans towards the shorter (waste) side, since
 * a warning a day early beats one a day late.
 */
export const LASTED_WEIGHT = 0.5;
/**
 * Each older observation counts this much of the one after it
 * (exponentially weighted moving average, newest first): the 7th most recent
 * counts about half as much as the newest, so habits that change show up.
 */
export const RECENCY_DECAY = 0.9;
/** The result stays within 50%–200% of the base rule... */
export const MIN_FACTOR = 0.5;
export const MAX_FACTOR = 2;
/** ...and observations outside 1/3×–3× of the base rule are treated as bad data. */
export const OUTLIER_FACTOR = 3;

// ---------------------------------------------------------------------------
// Observations

export type ObservationKind = "wasted" | "lasted";

/** One finished item: it kept `days` days (wasted), or at least `days` (lasted). */
export type ShelfLifeObservation = { days: number; kind: ObservationKind };

/** A used/wasted event plus what we need to turn it into an observation. */
export type FinishedItemEvent = {
  itemId: string;
  type: "used" | "wasted";
  /** When it was used/wasted, and when the item was added (instants). */
  at: Date | string;
  addedAt: Date | string;
  /** The acting user's timezone, for local dates (like the rest of the app). */
  timeZone: string;
  /** Snapshot on the event (null on events written before the columns existed). */
  purchaseDate: CalendarDate | null;
  expiryDate: CalendarDate | null;
  expirySource: "predicted" | "printed" | "manual" | null;
  predictedDays: number | null;
  /** The item has a "moved" event: it didn't stay in one location. */
  moved: boolean;
};

function localDate(at: Date | string, timeZone: string): CalendarDate {
  const instant = new Date(at);
  try {
    return dateInTimeZone(instant, timeZone);
  } catch {
    return dateInTimeZone(instant, "UTC");
  }
}

/**
 * What one used/wasted event teaches us, or null if it teaches nothing or the
 * data looks wrong. Rules:
 * - Moved items are skipped: shelf life depends on where food is, and an item
 *   that spent time in two places doesn't tell us about either. (The simpler
 *   correct option; most items never move.)
 * - Events without the snapshot dates (older events) are skipped.
 * - Bad data: negative days (bought "after" it was used, or a purchase date in
 *   the future), or wasted on the same day it was added (usually a mistake).
 * - wasted: observed = days held, but never MORE than the days it was
 *   expected to keep (the prediction the user saw, else `baseDays`). Waste is
 *   noticed late: binning something a week past its date says it went bad at
 *   some point by then, not that it lasted that long. So a late waste
 *   confirms the prediction and never lengthens it. Any expiry source counts:
 *   food going bad is real whatever date was on it.
 * - used: only AFTER the predicted expiry, and only for predicted dates
 *   (expiry_source "predicted"). Printed and manual dates are left out of
 *   this lower bound: an item with a long printed date (UHT milk, sealed
 *   packs) or a hand-typed one is often a different product from the
 *   category's typical fresh one, so "it lasted past the category's
 *   prediction" would unfairly stretch everyone's predictions.
 */
export function toObservation(
  event: FinishedItemEvent,
  baseDays: number,
): ShelfLifeObservation | null {
  if (event.moved) return null;
  if (!event.purchaseDate) return null;

  const eventDate = localDate(event.at, event.timeZone);
  const daysHeld = daysBetween(event.purchaseDate, eventDate);
  if (daysHeld < 0) return null;

  if (event.type === "wasted") {
    if (localDate(event.addedAt, event.timeZone) === eventDate) return null;
    const expected =
      event.expirySource === "predicted" && event.predictedDays !== null
        ? event.predictedDays
        : baseDays;
    return { days: Math.min(daysHeld, expected), kind: "wasted" };
  }

  if (event.expirySource !== "predicted" || !event.expiryDate) return null;
  if (eventDate <= event.expiryDate) return null; // eaten in time: says little
  return { days: daysHeld, kind: "lasted" };
}

/**
 * One observation per item, newest first, at most MAX_OBSERVATIONS. An item
 * with several events (a partial waste, then used) counts once: its first
 * waste if it has one (when it was first found going bad), else its use.
 */
export function observationsFromEvents(
  events: FinishedItemEvent[],
  baseDays: number,
): ShelfLifeObservation[] {
  const byItem = new Map<string, FinishedItemEvent>();
  const time = (e: FinishedItemEvent) => new Date(e.at).getTime();
  for (const event of events) {
    const current = byItem.get(event.itemId);
    if (!current) {
      byItem.set(event.itemId, event);
      continue;
    }
    const better =
      event.type === "wasted" && current.type !== "wasted"
        ? true
        : event.type === current.type && time(event) < time(current);
    if (better) byItem.set(event.itemId, event);
  }

  return [...byItem.values()]
    .sort((a, b) => time(b) - time(a))
    .map((event) => toObservation(event, baseDays))
    .filter((o): o is ShelfLifeObservation => o !== null)
    .slice(0, MAX_OBSERVATIONS);
}

// ---------------------------------------------------------------------------
// The adjusted number

export type AdaptedShelfLife = {
  days: number;
  /** Observations actually used (after the outlier filter). */
  sampleCount: number;
  /** 0–1: the share of the result that comes from observations, not the base rule. */
  confidence: number;
  /** days !== baseDays. */
  changed: boolean;
};

/**
 * The household's shelf life for one category in one location:
 *
 *   adjusted = (k·baseDays + Σ wᵢ·observedᵢ) / (k + Σ wᵢ)
 *
 * with k = PRIOR_WEIGHT and wᵢ = kind weight (WASTED_WEIGHT / LASTED_WEIGHT)
 * × RECENCY_DECAY^i (i = 0 for the newest). Then rounded to whole days and
 * clamped to MIN_FACTOR–MAX_FACTOR × baseDays, and never below 1 day.
 *
 * `observations` must be newest first. Fewer than MIN_OBSERVATIONS usable
 * ones (after dropping outliers) → the base rule, unchanged.
 *
 * Freezer: never adapted. FoodKeeper freezer times are about quality, not
 * safety, and are months long, so household habits (when they get round to
 * the peas) say nothing useful about them.
 */
export function adaptShelfLifeDays({
  baseDays,
  location,
  observations,
}: {
  baseDays: number;
  location: Location;
  observations: ShelfLifeObservation[];
}): AdaptedShelfLife {
  const unchanged = (sampleCount: number): AdaptedShelfLife => ({
    days: baseDays,
    sampleCount,
    confidence: 0,
    changed: false,
  });
  // A 0-day base (perishable food somewhere it doesn't belong) isn't adapted.
  if (location === "freezer" || baseDays <= 0) return unchanged(0);

  const usable = observations
    .filter(
      (o) =>
        Number.isFinite(o.days) &&
        o.days >= baseDays / OUTLIER_FACTOR &&
        o.days <= baseDays * OUTLIER_FACTOR,
    )
    .slice(0, MAX_OBSERVATIONS);
  if (usable.length < MIN_OBSERVATIONS) return unchanged(usable.length);

  let weightSum = 0;
  let weighted = 0;
  usable.forEach((o, i) => {
    const w = (o.kind === "wasted" ? WASTED_WEIGHT : LASTED_WEIGHT) * RECENCY_DECAY ** i;
    weightSum += w;
    weighted += w * o.days;
  });
  const raw = (PRIOR_WEIGHT * baseDays + weighted) / (PRIOR_WEIGHT + weightSum);

  const low = Math.max(1, Math.ceil(baseDays * MIN_FACTOR));
  const high = Math.floor(baseDays * MAX_FACTOR);
  const days = Math.min(high, Math.max(low, Math.round(raw)));

  return {
    days,
    sampleCount: usable.length,
    confidence: Math.round((weightSum / (PRIOR_WEIGHT + weightSum)) * 100) / 100,
    changed: days !== baseDays,
  };
}

// ---------------------------------------------------------------------------
// A household's effective rules (what the forms and the server both use)

/** A learned value for one category + location. */
export type ShelfLifeAdjustment = { days: number; baseDays: number; sampleCount: number };

/** Category slug → location → the household's learned days. */
export type ShelfLifeAdjustments = Record<string, Partial<Record<Location, ShelfLifeAdjustment>>>;

/**
 * Everything a form needs to predict like the server: the effective rules
 * (base rules with this household's learned days in place) and which of them
 * are learned (for the "Adjusted for your household" note).
 */
export type HouseholdShelfLife = {
  rules: ShelfLifeTable;
  adjustments: ShelfLifeAdjustments;
};

/**
 * The base table with the household's learned days in place. Only replaces
 * locations that HAVE a base rule (learned rows are only made for those), so
 * an unsuitable location still falls back exactly as before.
 */
export function applyAdjustments(
  base: ShelfLifeTable,
  adjustments: ShelfLifeAdjustments,
): ShelfLifeTable {
  const table: ShelfLifeTable = {};
  for (const [slug, rules] of Object.entries(base)) {
    const merged: CategoryShelfLife = { ...rules };
    for (const [location, adjustment] of Object.entries(adjustments[slug] ?? {}) as [
      Location,
      ShelfLifeAdjustment | undefined,
    ][]) {
      if (adjustment && merged[location] !== undefined) merged[location] = adjustment.days;
    }
    table[slug] = merged;
  }
  return table;
}

/** resolveShelfLifeDays() on the household's effective rules, plus the learned value used, if any. */
export function resolveHouseholdDays({
  categorySlug,
  location,
  shelfLife,
}: {
  categorySlug: string;
  location: Location;
  shelfLife: HouseholdShelfLife;
}): ShelfLifeResolution & { adjustment: ShelfLifeAdjustment | null } {
  const resolved = resolveShelfLifeDays({
    categorySlug,
    location,
    rules: shelfLife.rules[categorySlug],
  });
  const adjustment =
    resolved.basis === "rule" ? (shelfLife.adjustments[categorySlug]?.[location] ?? null) : null;
  return { ...resolved, adjustment };
}

/**
 * The base rule's days for this category + location (what USDA says), from
 * the effective rules: a learned value remembers the base it replaced.
 */
export function baseRuleDays(
  shelfLife: HouseholdShelfLife,
  categorySlug: string,
  location: Location,
): number | null {
  const learned = shelfLife.adjustments[categorySlug]?.[location];
  if (learned) return learned.baseDays;
  return shelfLife.rules[categorySlug]?.[location] ?? null;
}

function dayCount(days: number): string {
  return `${days} ${days === 1 ? "day" : "days"}`;
}

/** "Adjusted for your household: Berries keep about 4 days in the fridge for you (USDA says 6)." */
export function adjustmentNote({
  categoryName,
  location,
  days,
  baseDays,
}: {
  categoryName: string;
  location: Location;
  days: number;
  baseDays: number;
}): string {
  return `Adjusted for your household: ${categoryName} keeps about ${dayCount(days)} in the ${location} for you (USDA says ${baseDays}).`;
}

/**
 * The note for an existing item, or null: shown when its predicted date used
 * days different from the base rule (so the household's learned value).
 * Uses the item's own predicted_days, so items predicted before a reset
 * still explain themselves, and items predicted before learning never do.
 */
export function itemAdjustmentNote({
  item,
  categoryName,
  shelfLife,
}: {
  item: {
    categorySlug: string;
    location: Location;
    expirySource: "predicted" | "printed" | "manual";
    predictedDays: number | null;
  };
  categoryName: string;
  shelfLife: HouseholdShelfLife;
}): string | null {
  if (item.expirySource !== "predicted" || item.predictedDays === null) return null;
  const base = baseRuleDays(shelfLife, item.categorySlug, item.location);
  if (base === null || base === item.predictedDays) return null;
  return adjustmentNote({
    categoryName,
    location: item.location,
    days: item.predictedDays,
    baseDays: base,
  });
}
