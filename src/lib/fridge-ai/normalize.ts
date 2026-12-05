// Validates and normalizes the model's fridge-photo JSON. Pure; tested in
// normalize.test.ts. Lenient per field (a bad field gets a safe default or
// the entry is dropped), strict on the overall shape (no `items` array →
// bad_response, so the job retries).

import { z } from "zod";

import { AiError } from "@/lib/ai/errors";
import { MAX_DETECTIONS, type FridgeDetection } from "@/lib/fridge-scan";
import { ingredientTokens } from "@/lib/recipes/ingredient-name";

import { IMAGE_QUALITIES, type ImageQuality } from "./prompt";

const MAX_NAME = 60;
const MAX_COUNT = 99;
const DEFAULT_CONFIDENCE = 0.5;

export type FridgeReading = { imageQuality: ImageQuality; detections: FridgeDetection[] };

const responseSchema = z.object({
  image_quality: z.unknown().optional(),
  items: z.array(z.unknown()).max(500),
});

const itemSchema = z.object({
  name: z.unknown().optional(),
  category_slug: z.unknown().optional(),
  count: z.unknown().optional(),
  confidence: z.unknown().optional(),
});

function name(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/\s+/g, " ").trim().slice(0, MAX_NAME).trim();
  if (!cleaned || !/[a-z]/i.test(cleaned)) return null;
  return cleaned[0].toUpperCase() + cleaned.slice(1);
}

function toNumber(value: unknown): number | null {
  const n =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : NaN;
  return Number.isFinite(n) ? n : null;
}

function count(value: unknown): number | null {
  const n = toNumber(value);
  if (n === null || n < 1) return null;
  return Math.min(Math.round(n), MAX_COUNT);
}

function confidence(value: unknown): number {
  const n = toNumber(value);
  if (n === null) return DEFAULT_CONFIDENCE;
  return Math.round(Math.min(1, Math.max(0, n)) * 1000) / 1000;
}

/** Same food, however it's written ("Eggs" = "egg", "Baby Spinach" = "baby spinach"). */
function key(value: string): string {
  const tokens = ingredientTokens(value);
  return (tokens.length > 0 ? tokens : [value.toLowerCase()]).join(" ");
}

export function normalizeFridgeScan(raw: unknown, knownSlugs: readonly string[]): FridgeReading {
  const parsed = responseSchema.safeParse(raw);
  if (!parsed.success) throw new AiError("bad_response", "The model's answer had no items list.");

  const slugs = new Set(knownSlugs);
  const quality = parsed.data.image_quality;
  const imageQuality: ImageQuality =
    typeof quality === "string" && (IMAGE_QUALITIES as readonly string[]).includes(quality)
      ? (quality as ImageQuality)
      : "ok";

  const byKey = new Map<string, FridgeDetection>();
  for (const entry of parsed.data.items) {
    const item = itemSchema.safeParse(entry);
    if (!item.success) continue;
    const itemName = name(item.data.name);
    if (!itemName) continue;
    const slug =
      typeof item.data.category_slug === "string" && slugs.has(item.data.category_slug)
        ? item.data.category_slug
        : null;
    const detection: FridgeDetection = {
      name: itemName,
      categorySlug: slug,
      quantity: count(item.data.count),
      unit: null,
      confidence: confidence(item.data.confidence),
    };
    detection.unit = detection.quantity === null ? null : "item";

    const k = key(itemName);
    const existing = byKey.get(k);
    if (!existing) {
      byKey.set(k, detection);
      continue;
    }
    // A duplicate: keep one entry. The surer one's name and category win;
    // counts aren't added up (the model probably listed the same food twice).
    const best = detection.confidence > existing.confidence ? detection : existing;
    byKey.set(k, {
      ...best,
      categorySlug: best.categorySlug ?? existing.categorySlug ?? detection.categorySlug,
      quantity: Math.max(existing.quantity ?? 0, detection.quantity ?? 0) || null,
      unit: existing.quantity !== null || detection.quantity !== null ? "item" : null,
    });
  }

  return { imageQuality, detections: [...byKey.values()].slice(0, MAX_DETECTIONS) };
}
