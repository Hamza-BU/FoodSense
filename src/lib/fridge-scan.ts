// Fridge scans: values and logic shared by the server, the background job and
// client components. Pure: no database, no SDKs, unit-tested.
//
// A scan's photo shows only part of a shelf, and food hides behind other
// food. So the matching is generous towards "already tracked" (a detection
// claims every tracked item with a matching name), and "remove" is only ever
// a suggestion the user has to tick, item by item.

import { z } from "zod";

import { ITEM_UNITS, type ItemUnit } from "@/db/constants";
import type { CalendarDate, Location } from "@/lib/expiry";
import { ingredientMatches, toIngredientName } from "@/lib/recipes/ingredient-name";

/** The private Storage bucket for fridge photos. Never public. */
export const FRIDGE_SCANS_BUCKET = "fridge-scans";

export function fridgeScanStoragePath(householdId: string, scanId: string): string {
  return `${householdId}/${scanId}.jpg`;
}

/** Scans per household per rolling 24 hours (each one is a paid AI call). */
/**
 * Longest side of an uploaded shelf photo. Larger than receipts (1600): a
 * shelf has many small items, and more pixels help the model read them. A
 * 2048 px JPEG at 0.85 is ~0.5–1.5 MB, well under the bucket's 5 MB.
 */
export const FRIDGE_PHOTO_MAX_SIDE = 2048;

export const FRIDGE_SCANS_PER_DAY = 10;
/** Unconfirmed photos are deleted after this long (the hourly cleanup). */
export const UNCONFIRMED_PHOTO_HOURS = 24;
/** A scan still "reading" after this long counts as stuck: "Try again" may restart it. */
export const STUCK_SCAN_MS = 3 * 60_000;
/** Detections below this are shown unchecked, marked "Not sure". */
export const CONFIDENT = 0.5;
/** Below this share of a location's tracked items seen, warn that the photo may not show everything. */
export const LOW_COVERAGE = 0.3;
/** Most detections kept from one photo. */
export const MAX_DETECTIONS = 40;

export type FridgeScanStatus =
  | "uploading"
  | "uploaded"
  | "processing"
  | "ready"
  | "failed"
  | "confirmed"
  | "cancelled";

/** Statuses where the page stops polling. */
export function isScanSettled(status: FridgeScanStatus): boolean {
  return status !== "uploaded" && status !== "processing";
}

// ---------------------------------------------------------------------------
// Failures (stored as friendly text, never raw errors)

export type FridgeScanFailure =
  | "too_dark"
  | "blurry"
  | "no_food"
  | "rate_limited"
  | "ai_busy"
  | "image_missing"
  | "not_configured"
  | "unknown";

const FAILURE_MESSAGES: Record<FridgeScanFailure, string> = {
  too_dark: "That photo was too dark to read. Try again with the light on.",
  blurry: "That photo was too blurry. Hold the phone still and try again.",
  no_food: "We couldn't see any food in that photo. Try one shelf at a time, with the door fully open.",
  rate_limited: "We're reading a lot of photos right now. Please try again in a minute.",
  ai_busy:
    "The photo reader (Google Gemini) is overloaded right now. Please try again in a few minutes.",
  image_missing: "We couldn't find this photo any more. Please take a new one.",
  not_configured: "Fridge scanning isn't set up yet. Please add your items manually for now.",
  unknown: "Something went wrong while reading this photo. Please try again.",
};

export function fridgeScanFailureMessage(code: string): string {
  return Object.hasOwn(FAILURE_MESSAGES, code)
    ? FAILURE_MESSAGES[code as FridgeScanFailure]
    : FAILURE_MESSAGES.unknown;
}

// ---------------------------------------------------------------------------
// Matching against the inventory

/** One food the AI saw (after normalizeFridgeScan). */
export type FridgeDetection = {
  name: string;
  categorySlug: string | null;
  /** A rough count, when clear. */
  quantity: number | null;
  unit: ItemUnit | null;
  /** 0–1. */
  confidence: number;
};

/** An inventory item, as matching needs it. */
export type MatchableItem = {
  id: string;
  name: string;
  categorySlug: string;
  location: Location;
  status: "active" | "used" | "wasted";
  expiryDate: CalendarDate;
};

export type FridgeMatch = {
  /** Seen, and these tracked items are it (no action; may be empty when another detection claimed them). */
  keep: { detection: FridgeDetection; itemIds: string[] }[];
  /** Seen, not tracked: suggest adding. */
  add: FridgeDetection[];
  /** Tracked in this location, not seen: suggest checking (never pre-selected). */
  remove: MatchableItem[];
};

function sameName(a: string, b: string): boolean {
  return toIngredientName(a) === toIngredientName(b);
}

/**
 * Matches what the photo shows against the household's ACTIVE items in the
 * scanned location.
 *
 * - Names match by ingredient tokens (ingredientMatches: "baby spinach" =
 *   "Spinach", but "coconut milk" ≠ "Milk").
 * - Category is the tie-breaker: an item in the detection's category is
 *   matched first; one in ANOTHER category only if the names are the same
 *   ("Milk chocolate" isn't the milk).
 * - Each item matches at most one detection; the most confident detection
 *   goes first. A detection claims EVERY unclaimed item that matches (two
 *   cartons tracked separately are both "seen" when the photo shows milk),
 *   which errs towards keeping food rather than suggesting removing it.
 */
export function matchDetections(
  detections: FridgeDetection[],
  inventoryItems: MatchableItem[],
  location: Location,
): FridgeMatch {
  const candidates = inventoryItems
    .filter((item) => item.status === "active" && item.location === location)
    .sort((a, b) => (a.expiryDate < b.expiryDate ? -1 : a.expiryDate > b.expiryDate ? 1 : 0));
  const claimed = new Set<string>();
  const keep: FridgeMatch["keep"] = [];
  const add: FridgeDetection[] = [];

  const order = detections
    .map((detection, index) => ({ detection, index }))
    .sort((a, b) => b.detection.confidence - a.detection.confidence || a.index - b.index);
  const results = new Map<number, string[] | null>();

  for (const { detection, index } of order) {
    const matchesName = (item: MatchableItem) => {
      if (!ingredientMatches(detection.name, item.name)) return false;
      const sameCategory = !detection.categorySlug || detection.categorySlug === item.categorySlug;
      return sameCategory || sameName(detection.name, item.name);
    };
    const all = candidates.filter(matchesName);
    const matching = all.filter((item) => !claimed.has(item.id));
    // Same category first (the tie-breaker), then soonest expiry.
    matching.sort(
      (a, b) =>
        Number(b.categorySlug === detection.categorySlug) -
        Number(a.categorySlug === detection.categorySlug),
    );
    for (const item of matching) claimed.add(item.id);
    // Matching only items another detection already claimed ("Milk" after
    // "Whole milk" took both cartons): still tracked food, never an add.
    results.set(index, all.length > 0 ? matching.map((item) => item.id) : null);
  }

  // Back in the photo's order.
  detections.forEach((detection, index) => {
    const itemIds = results.get(index) ?? null;
    if (itemIds) keep.push({ detection, itemIds });
    else add.push(detection);
  });

  return { keep, add, remove: candidates.filter((item) => !claimed.has(item.id)) };
}

/**
 * Whether to warn "This photo may not show everything": it saw (as tracked
 * food) under LOW_COVERAGE of the items tracked in that location.
 */
export function showsLittle({ seen, tracked }: { seen: number; tracked: number }): boolean {
  return tracked >= 3 && seen / tracked < LOW_COVERAGE;
}

// ---------------------------------------------------------------------------
// The review screen

export type FridgeScanView = {
  id: string;
  status: FridgeScanStatus;
  location: Location;
  /** Friendly message when failed. */
  error: string | null;
  /** ISO timestamps. */
  createdAt: string;
  updatedAt: string;
  add: {
    id: string;
    name: string;
    categorySlug: string | null;
    quantity: number | null;
    unit: ItemUnit | null;
    confidence: number;
  }[];
  remove: {
    id: string;
    itemId: string;
    version: number;
    name: string;
    expiryDate: CalendarDate;
  }[];
  keep: { id: string; name: string }[];
  /** Active items in the location when the scan was read. */
  trackedCount: number;
  /** After confirm: what was done. */
  result: { added: number; used: number; wasted: number } | null;
};

/** Checked by default: confident adds only. Removes never. */
export function addCheckedByDefault(confidence: number): boolean {
  return confidence >= CONFIDENT;
}

/** "Add 3 · Remove 1" (or the one that applies). */
export function confirmLabel(adds: number, removes: number): string {
  const parts: string[] = [];
  if (adds > 0) parts.push(`Add ${adds}`);
  if (removes > 0) parts.push(`Remove ${removes}`);
  return parts.length > 0 ? parts.join(" · ") : "Nothing to change";
}

/** "Added 3 items and removed 1" for the toast. */
export function confirmSummary({
  added,
  removed,
  skipped,
}: {
  added: number;
  removed: number;
  skipped: number;
}): string {
  const plural = (n: number) => `${n} ${n === 1 ? "item" : "items"}`;
  const parts: string[] = [];
  if (added > 0) parts.push(`added ${plural(added)}`);
  if (removed > 0) parts.push(`removed ${removed}`);
  let text = parts.length > 0 ? parts.join(" and ") : "Nothing changed";
  text = text[0].toUpperCase() + text.slice(1);
  if (skipped > 0) {
    text += `. ${skipped} changed meanwhile and ${skipped === 1 ? "was" : "were"} left as ${skipped === 1 ? "it was" : "they were"}`;
  }
  return text;
}

// ---------------------------------------------------------------------------
// The confirm payload (validated on the server)

export const confirmFridgeScanSchema = z.object({
  scanId: z.uuid(),
  adds: z
    .array(
      z.object({
        detectionId: z.uuid(),
        name: z.string().trim().min(1, { error: "Enter a name." }).max(100),
        categorySlug: z.string().min(1, { error: "Choose a category." }).max(100),
        quantity: z.number().positive({ error: "The amount must be more than 0." }).max(100_000),
        unit: z.enum(ITEM_UNITS),
      }),
    )
    .max(MAX_DETECTIONS),
  removes: z
    .array(
      z.object({
        detectionId: z.uuid(),
        itemId: z.uuid(),
        version: z.int().positive(),
        how: z.enum(["used", "wasted"]),
      }),
    )
    .max(200),
  /** The device's today (purchase date of the adds), accepted within a day of UTC. */
  today: z.iso.date(),
});

export type ConfirmFridgeScanInput = z.input<typeof confirmFridgeScanSchema>;
