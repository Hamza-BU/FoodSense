// Reviewing and confirming a parsed receipt: the confirm payload, the review
// screen's input parsing, and the accuracy measure. Pure (zod only); used by
// the review screen, the confirm action and receipt-review.test.ts.

import { z } from "zod";

import { ITEM_UNITS } from "@/db/constants";
import {
  addDays,
  isCalendarDate,
  predictExpiryDate,
  resolveShelfLifeDays,
  type CalendarDate,
  type CategoryShelfLife,
  type Location,
} from "@/lib/expiry";

import { sameName } from "./receipt-corrections";

export const MAX_CONFIRM_LINES = 150;
export const MAX_ITEM_NAME = 100;
export const MAX_STORE_NAME = 100;
const MAX_QUANTITY = 100_000;
const MAX_PRICE_CENTS = 10_000_000;
const LOCATIONS = ["fridge", "freezer", "pantry"] as const;

// ------------------------------------------------------- review inputs

const QUANTITY_RE = /^\d{1,6}(\.\d{1,3})?$/;
const PRICE_RE = /^(\d{1,5}(\.\d{0,2})?|\.\d{1,2})$/;

/** "2.5" → 2.5; null if it isn't a quantity above 0. */
export function parseQuantityInput(text: string): number | null {
  const trimmed = text.trim();
  if (!QUANTITY_RE.test(trimmed)) return null;
  const n = Number(trimmed);
  return n > 0 && n <= MAX_QUANTITY ? n : null;
}

/**
 * "3.49" or "$3.49" → 349; "" → null (no price); undefined if it isn't a
 * price. Parsed from the string, so there's no floating-point rounding.
 */
export function parsePriceInput(text: string): number | null | undefined {
  const trimmed = text.trim().replace(/^\$\s*/, "");
  if (trimmed === "") return null;
  if (!PRICE_RE.test(trimmed)) return undefined;
  const [whole = "", frac = ""] = trimmed.split(".");
  return Number(whole || "0") * 100 + Number(frac.padEnd(2, "0"));
}

/** 349 → "3.49" for the price input. Negative or missing → "". */
export function priceInputValue(cents: number | null): string {
  if (cents === null || cents < 0) return "";
  return (cents / 100).toFixed(2);
}

/**
 * The expiry a line would get if added now: the same rules as the server
 * (resolveShelfLifeDays + predictExpiryDate). Null without a category or a
 * valid purchase date. Only a preview: confirmReceipt recomputes it.
 */
export function predictLineExpiry({
  categorySlug,
  location,
  purchaseDate,
  rules,
}: {
  categorySlug: string;
  location: Location;
  purchaseDate: string;
  rules: CategoryShelfLife | undefined;
}): CalendarDate | null {
  if (!categorySlug || !isCalendarDate(purchaseDate)) return null;
  const { days } = resolveShelfLifeDays({ categorySlug, location, rules });
  return predictExpiryDate({ purchaseDate, days }).expiryDate;
}

/** True if that expiry is before today (expiring today still counts as fine). */
export function isAlreadyExpired(expiry: CalendarDate | null, today: CalendarDate | null): boolean {
  return expiry !== null && today !== null && expiry < today;
}

/**
 * Whether a line starts checked, until the user ticks or edits it: food, and
 * not already expired (on an old receipt, short-lived food like fruit is
 * probably eaten or thrown away by now). Non-food starts unchecked.
 */
export function includedByDefault(
  food: boolean,
  expiry: CalendarDate | null,
  today: CalendarDate | null,
): boolean {
  return food && !isAlreadyExpired(expiry, today);
}

export type DraftLine = { name: string; categorySlug: string; quantity: string; price: string };
export type DraftField = "name" | "categorySlug" | "quantity" | "price";

/** What's wrong with an included line on the review screen (empty = fine). */
export function draftLineErrors(draft: DraftLine): Partial<Record<DraftField, string>> {
  const errors: Partial<Record<DraftField, string>> = {};
  const name = draft.name.trim();
  if (!name) errors.name = "Enter a name.";
  else if (name.length > MAX_ITEM_NAME) errors.name = "Keep the name under 100 characters.";
  if (!draft.categorySlug) errors.categorySlug = "Choose a category.";
  if (parseQuantityInput(draft.quantity) === null) errors.quantity = "Enter an amount like 1 or 0.5.";
  if (parsePriceInput(draft.price) === undefined) errors.price = "Enter a price like 3.49.";
  return errors;
}

// ------------------------------------------------------- confirm payload

const confirmLineSchema = z.object({
  lineId: z.uuid(),
  name: z.string().trim().min(1, { error: "Every item needs a name." }).max(MAX_ITEM_NAME),
  categorySlug: z.string().trim().min(1, { error: "Every item needs a category." }).max(64),
  quantity: z
    .number()
    .positive()
    .max(MAX_QUANTITY)
    .transform((n) => Math.round(n * 1000) / 1000),
  unit: z.enum(ITEM_UNITS),
  location: z.enum(LOCATIONS),
  priceCents: z.number().int().min(0).max(MAX_PRICE_CENTS).nullable(),
});

/** Only the lines being added are sent; the others count as left out. */
const confirmSchema = z.object({
  receiptId: z.uuid(),
  storeName: z
    .string()
    .trim()
    .max(MAX_STORE_NAME)
    .transform((v) => v || null),
  purchaseDate: z.string().trim().refine(isCalendarDate, { error: "Enter the purchase date." }),
  lines: z
    .array(confirmLineSchema)
    .min(1, { error: "Choose at least one item to add." })
    .max(MAX_CONFIRM_LINES),
  // Left-out lines that were unchecked because they'd already be expired (an
  // old receipt). Not an AI mistake, so accuracy leaves them out. Only used
  // for that measure.
  expiredLineIds: z.array(z.uuid()).max(MAX_CONFIRM_LINES).default([]),
});

export type ConfirmReceiptInput = z.input<typeof confirmSchema>;
export type ConfirmReceiptPayload = z.output<typeof confirmSchema>;
export type ConfirmLine = ConfirmReceiptPayload["lines"][number];

/**
 * Validates the confirm payload. `todayUtc` is the server's UTC date: the
 * purchase date may be at most one day ahead of it (the user's timezone can be
 * up to UTC+14). Lines must be distinct.
 */
export function parseConfirmPayload(
  raw: unknown,
  todayUtc: CalendarDate,
): { ok: true; data: ConfirmReceiptPayload } | { ok: false; error: string } {
  const parsed = confirmSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const known = issue?.message && !issue.message.startsWith("Invalid") ? issue.message : null;
    return { ok: false, error: known ?? "Some details aren't valid. Check the items and try again." };
  }
  const data = parsed.data;
  if (data.purchaseDate > addDays(todayUtc, 1)) {
    return { ok: false, error: "The purchase date can't be in the future." };
  }
  if (new Set(data.lines.map((l) => l.lineId)).size !== data.lines.length) {
    return { ok: false, error: "Some details aren't valid. Check the items and try again." };
  }
  return { ok: true, data };
}

// ------------------------------------------------------------- accuracy

/** One receipt line at confirm time, for measuring accuracy. */
export type AccuracyLine = {
  /** The AI's own answer (receipt_lines.ai_*), before any saved correction. */
  ai: { isFood: boolean; name: string | null; categorySlug: string | null };
  /** What the review screen started with (AI + saved correction). */
  shown: { isFood: boolean; name: string | null; categorySlug: string | null };
  appliedCorrection: boolean;
  /** What the user added; null if they left the line out. */
  final: { name: string; categorySlug: string } | null;
  /** Left out because it would already be expired: not counted at all. */
  leftOutAsExpired?: boolean;
};

type Tally = { kept: number; total: number; rate: number | null };

function tally(kept: number, total: number): Tally {
  return { kept, total, rate: total === 0 ? null : Math.round((kept / total) * 1000) / 1000 };
}

const keptAs = (
  final: AccuracyLine["final"],
  answer: { name: string | null; categorySlug: string | null },
) => final !== null && sameName(final.name, answer.name) && final.categorySlug === answer.categorySlug;

/**
 * How good the reading was, three ways:
 * - ai (stored as receipts.accuracy, the 85% target): of the food lines the AI
 *   found, the share the user added with the AI's OWN name and category.
 *   Lines a saved correction filled are compared with the AI's original
 *   answer too, so corrections can never make the AI look better.
 * - remembered: of the lines a correction filled, the share kept as filled
 *   (is the memory right?).
 * - onScreen: of the food lines shown, the share kept as shown (AI + memory:
 *   how much the user actually had to fix).
 * Lines left out because they'd already be expired say nothing about the
 * reading, so they're not counted in any of the three.
 */
export function measureAccuracy(all: readonly AccuracyLine[]): {
  ai: Tally;
  remembered: Tally;
  onScreen: Tally;
} {
  const lines = all.filter((l) => !(l.leftOutAsExpired && l.final === null));
  const aiFood = lines.filter((l) => l.ai.isFood);
  const remembered = lines.filter((l) => l.appliedCorrection);
  const shownFood = lines.filter((l) => l.shown.isFood);
  return {
    ai: tally(aiFood.filter((l) => keptAs(l.final, l.ai)).length, aiFood.length),
    remembered: tally(remembered.filter((l) => keptAs(l.final, l.shown)).length, remembered.length),
    onScreen: tally(shownFood.filter((l) => keptAs(l.final, l.shown)).length, shownFood.length),
  };
}

/** "Added 12 items from ALDI" */
export function confirmMessage(count: number, storeName: string | null): string {
  const items = `${count} ${count === 1 ? "item" : "items"}`;
  return storeName ? `Added ${items} from ${storeName}` : `Added ${items} from your receipt`;
}
