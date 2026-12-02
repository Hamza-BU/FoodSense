// Validates and normalizes a model's receipt JSON. Pure; unit-tested in
// normalize.test.ts. Models follow the schema most of the time, not always,
// so this is lenient per field (a bad field gets a safe default) but strict
// on the overall shape (no `lines` array → bad_response).

import { z } from "zod";

import { ITEM_UNITS, type ItemUnit } from "@/db/constants";
import { isCalendarDate } from "@/lib/expiry";

import { ReceiptAiError, type ParsedReceipt, type ParsedReceiptLine } from "./types";

export const MAX_RECEIPT_LINES = 150;
const MAX_TEXT = 200;
const MAX_NAME = 100;
const MAX_QUANTITY = 100_000;
/** Used when the model gives no confidence. */
const DEFAULT_CONFIDENCE = 0.5;

const responseSchema = z.object({
  store_name: z.unknown().optional(),
  purchase_date: z.unknown().optional(),
  lines: z.array(z.unknown()).max(1000),
});

const lineSchema = z.object({
  raw_text: z.unknown().optional(),
  name: z.unknown().optional(),
  category_slug: z.unknown().optional(),
  quantity: z.unknown().optional(),
  unit: z.unknown().optional(),
  price_cents: z.unknown().optional(),
  is_food: z.unknown().optional(),
  confidence: z.unknown().optional(),
});

/** Trimmed, length-capped text; empty or not a string → null. */
function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.replace(/\s+/g, " ").trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

/** A finite number from a number or numeric string, else null. */
function toNumber(value: unknown): number | null {
  const n =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : NaN;
  return Number.isFinite(n) ? n : null;
}

function quantity(value: unknown): number {
  const n = toNumber(value);
  if (n === null || n <= 0) return 1;
  return Math.min(Math.round(n * 1000) / 1000, MAX_QUANTITY);
}

function unit(value: unknown): ItemUnit {
  if (typeof value !== "string") return "item";
  const lower = value.trim().toLowerCase();
  return (ITEM_UNITS as readonly string[]).includes(lower) ? (lower as ItemUnit) : "item";
}

function priceCents(value: unknown): number | null {
  const n = toNumber(value);
  if (n === null || Math.abs(n) > 10_000_000) return null;
  return Math.round(n);
}

function confidence(value: unknown): number {
  const n = toNumber(value);
  if (n === null) return DEFAULT_CONFIDENCE;
  return Math.round(Math.min(1, Math.max(0, n)) * 1000) / 1000;
}

function isFood(value: unknown, categorySlug: string | null): boolean {
  if (typeof value === "boolean") return value;
  if (value === "true") return true;
  if (value === "false") return false;
  // Unknown: food only if the model put it in one of our categories.
  return categorySlug !== null;
}

/**
 * "4 Hass avocados" (quantity 4) → "Hass avocados": the count is already the
 * quantity. Only a leading number equal to a count quantity (also "4x", "4 x",
 * "4@"), so "7 grain bread" with quantity 1 keeps its name. Exported for tests.
 */
export function withoutCount(name: string, qty: number, lineUnit: ItemUnit): string {
  if (lineUnit !== "item" && lineUnit !== "pack" && lineUnit !== "bunch") return name;
  const match = /^(\d+)\s*(?:x|×|@)?\s+(.+)$/i.exec(name);
  if (!match || Number(match[1]) !== qty) return name;
  const rest = match[2].trim();
  return rest ? rest.charAt(0).toUpperCase() + rest.slice(1) : name;
}

// ------------------------------------------------- weighed produce lines
//
// Receipts print produce sold by weight over several lines, e.g. (ALDI):
//   262747 Bananas LRW 0.36 FB
//   (G) 0.66lb - (T) 0.01lb          ← gross − tare
//   (N) 0.65 lb x 0.55/lb            ← NET weight × price per lb
// or on one line: "BANANAS 0.65 lb @ 0.55/lb 0.36". The prompt asks the model
// to merge these; mergeWeightLines() is the safety net when it doesn't.

type WeightUnit = "lb" | "kg" | "g" | "oz";
const NUM = String.raw`(\d+(?:[.,]\d+)?)`;
const W_UNIT = String.raw`(lbs?|kg|g|oz)`;
/** "(N) 0.65 lb" */
const NET_RE = new RegExp(String.raw`\(\s*N\s*\)\s*${NUM}\s*${W_UNIT}\b`, "i");
/** "0.65 lb @ 0.55/lb", "2.13 LB x $1.99 /LB" (weight, then price per unit) */
const AT_RE = new RegExp(
  String.raw`${NUM}\s*${W_UNIT}\s*(?:@|x|×)\s*\$?\s*${NUM}\s*\/\s*${W_UNIT}\b`,
  "i",
);
/** "(G) 0.66lb - (T) 0.01lb" */
const GROSS_TARE_RE = /\(\s*[GT]\s*\)\s*\d/i;

function toWeightUnit(raw: string): WeightUnit {
  const u = raw.toLowerCase();
  return u.startsWith("lb") ? "lb" : (u as WeightUnit);
}

const parseNum = (s: string) => Number(s.replace(",", "."));

export type WeightInfo = {
  /** The net weight sold, if the text states one. */
  net: { quantity: number; unit: WeightUnit } | null;
  /** Price per unit, in cents, if stated ("@ 0.55/lb"). */
  unitPriceCents: number | null;
  /** True when the text is only weight details (no product name of its own). */
  detailOnly: boolean;
};

/** Reads weight details from a printed line. Null if it has none. Pure; exported for tests. */
export function parseWeightInfo(rawText: string): WeightInfo | null {
  const at = AT_RE.exec(rawText);
  const net = NET_RE.exec(rawText);
  const grossTare = GROSS_TARE_RE.test(rawText);
  if (!at && !net && !grossTare) return null;

  const weight = net ?? at;
  const quantity = weight ? parseNum(weight[1]) : NaN;
  // Whatever's left once the weight notation is removed: a product name?
  const leftover = rawText
    .replace(/\(\s*[NGT]\s*\)/gi, " ")
    .replace(/\$?\d+(?:[.,]\d+)?/g, " ")
    .replace(/\b(?:lbs?|kg|g|oz|x|net|wt|tare|gross)\b/gi, " ")
    .replace(/[@×/\-*:()$]/g, " ");
  return {
    net:
      weight && quantity > 0 && Number.isFinite(quantity)
        ? { quantity: Math.round(quantity * 1000) / 1000, unit: toWeightUnit(weight[2]) }
        : null,
    unitPriceCents: at ? Math.round(parseNum(at[3]) * 100) : null,
    detailOnly: !/[a-z]{3,}/i.test(leftover),
  };
}

const isWeightUnit = (unit: ItemUnit) => unit === "lb" || unit === "kg" || unit === "g" || unit === "oz";

/**
 * Merges weight-only lines into the product they belong to (the line before,
 * or the line after when the price fits that one better), using the net
 * weight as the product's quantity. Lines with the weight on the product line
 * itself get their quantity fixed too. Returns new lines (positions not yet set).
 */
export function mergeWeightLines(lines: ParsedReceiptLine[]): ParsedReceiptLine[] {
  const out = lines.map((line) => ({ ...line }));
  const infos = out.map((line) => parseWeightInfo(line.rawText));
  const removed = new Set<number>();

  const applyNet = (target: ParsedReceiptLine, info: WeightInfo) => {
    // Only replace a count; keep a weight the model already set.
    if (info.net && !isWeightUnit(target.unit)) {
      target.quantity = info.net.quantity;
      target.unit = info.net.unit;
    }
  };
  // Could `target` be the product these weight details belong to?
  const isProduct = (index: number) =>
    index >= 0 &&
    index < out.length &&
    !removed.has(index) &&
    !infos[index]?.detailOnly &&
    out[index].isFood;
  const priceFits = (target: ParsedReceiptLine, info: WeightInfo) => {
    if (!info.net || info.unitPriceCents === null || target.priceCents === null) return false;
    const expected = info.net.quantity * info.unitPriceCents;
    return Math.abs(expected - target.priceCents) <= Math.max(2, expected * 0.03);
  };

  out.forEach((line, i) => {
    const info = infos[i];
    if (!info) return;
    if (!info.detailOnly) {
      // Weight printed on the product line itself.
      if (line.isFood) applyNet(line, info);
      return;
    }

    // The nearest product above (skipping other detail lines, e.g. G/T then N).
    let before = i - 1;
    while (before >= 0 && (removed.has(before) || infos[before]?.detailOnly)) before--;
    const after = i + 1;
    const candidates = [before, after].filter(isProduct);
    if (candidates.length === 0) return; // nothing to attach to: leave it as is

    const target =
      candidates.find((c) => priceFits(out[c], info)) ??
      // Otherwise the line above, unless it already has a weight of its own.
      (isProduct(before) && !(isWeightUnit(out[before].unit) && info.net) ? before : candidates[0]);

    const product = out[target];
    product.rawText = (
      target < i ? `${product.rawText} | ${line.rawText}` : `${line.rawText} | ${product.rawText}`
    ).slice(0, MAX_TEXT);
    applyNet(product, info);
    if (product.priceCents === null) product.priceCents = line.priceCents;
    removed.add(i);
  });

  return out.filter((_, i) => !removed.has(i));
}

/**
 * Validates the model's JSON and returns a clean ParsedReceipt:
 * weight-only lines merged into their product (mergeWeightLines),
 * unknown category slugs → null (and non-food lines never have a category),
 * confidence clamped to 0–1, quantity defaults to 1 and unit to "item",
 * prices rounded to whole cents, lines with no text dropped, dates checked.
 * Throws ReceiptAiError("bad_response") if the overall shape is wrong.
 */
export function normalizeReceipt(raw: unknown, categorySlugs: Iterable<string>): ParsedReceipt {
  const parsed = responseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ReceiptAiError("bad_response", "The model's answer didn't match the receipt schema.");
  }
  const known = new Set(categorySlugs);

  const lines: ParsedReceiptLine[] = [];
  for (const rawLine of parsed.data.lines) {
    if (lines.length >= MAX_RECEIPT_LINES) break;
    const line = lineSchema.safeParse(rawLine);
    if (!line.success) continue;
    const l = line.data;

    const name = text(l.name, MAX_NAME);
    const rawText = text(l.raw_text, MAX_TEXT) ?? name;
    if (!rawText) continue; // nothing to show for this line

    const slug = typeof l.category_slug === "string" ? l.category_slug.trim() : "";
    const knownSlug = known.has(slug) ? slug : null;
    const food = isFood(l.is_food, knownSlug);

    const qty = quantity(l.quantity);
    const lineUnit = unit(l.unit);
    lines.push({
      position: lines.length,
      rawText,
      name: name && withoutCount(name, qty, lineUnit),
      categorySlug: food ? knownSlug : null,
      quantity: qty,
      unit: lineUnit,
      priceCents: priceCents(l.price_cents),
      isFood: food,
      confidence: confidence(l.confidence),
    });
  }

  const date = typeof parsed.data.purchase_date === "string" ? parsed.data.purchase_date.trim() : "";
  return {
    storeName: text(parsed.data.store_name, MAX_NAME),
    purchaseDate: isCalendarDate(date) ? date : null,
    lines: mergeWeightLines(lines).map((line, position) => ({ ...line, position })),
  };
}
