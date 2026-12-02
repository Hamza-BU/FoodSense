// Learning from the user's corrections (receipt_corrections). Pure; tested in
// receipt-corrections.test.ts. The database side is in receipt-processing.ts
// (applying them while parsing) and receipt-review-actions.ts (saving them
// when a receipt is confirmed).

import type { ItemUnit } from "@/db/constants";
import type { Location } from "@/lib/expiry";
import type { ParsedReceiptLine, ReceiptHint } from "@/lib/receipt-ai/types";

import { normalizeRawKey, normalizeStoreKey } from "./receipt-keys";

/** A saved correction, as read from receipt_corrections. */
export type Correction = {
  id: string;
  storeKey: string;
  rawKey: string;
  name: string;
  categorySlug: string | null;
  unit: ItemUnit | null;
  /** Where they keep it, if not the category's usual place. */
  location: Location | null;
};

/** Units that count things. A remembered unit is only applied between these. */
const COUNT_UNITS: ReadonlySet<ItemUnit> = new Set<ItemUnit>(["item", "pack", "bunch"]);

/** Same product name, ignoring case and spacing. */
export function sameName(a: string | null, b: string | null): boolean {
  const clean = (s: string | null) => (s ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  return clean(a) === clean(b);
}

/**
 * The correction for a line: this store's first, else one saved without a
 * store name (store_key "").
 */
export function findCorrection(
  corrections: readonly Correction[],
  storeKey: string,
  rawKey: string,
): Correction | undefined {
  if (!rawKey) return undefined;
  return (
    corrections.find((c) => c.storeKey === storeKey && c.rawKey === rawKey) ??
    corrections.find((c) => c.storeKey === "" && c.rawKey === rawKey)
  );
}

/** A parsed line plus the AI's own answer and whether a correction filled it. */
export type CorrectedLine = ParsedReceiptLine & {
  ai: { name: string | null; categorySlug: string | null; quantity: number; isFood: boolean };
  appliedCorrection: boolean;
  /** A remembered location (receipt_lines.suggested_location); null = category default. */
  suggestedLocation: Location | null;
};

/**
 * Fills lines from the household's saved corrections. The AI's own answer is
 * kept in `ai` (stored as receipt_lines.ai_*), so accuracy can still be
 * measured against the AI alone. A correction sets the name and category
 * (which makes the line food), the location if one was remembered, and,
 * between count units only, the unit: a weight printed on this receipt
 * always wins over a remembered unit.
 * `knownSlugs` guards against a category that no longer exists.
 */
export function applyCorrections(
  lines: readonly ParsedReceiptLine[],
  storeName: string | null,
  corrections: readonly Correction[],
  knownSlugs: ReadonlySet<string>,
): { lines: CorrectedLine[]; usedIds: string[] } {
  const storeKey = normalizeStoreKey(storeName);
  const usedIds = new Set<string>();

  const out = lines.map((line): CorrectedLine => {
    const ai = {
      name: line.name,
      categorySlug: line.categorySlug,
      quantity: line.quantity,
      isFood: line.isFood,
    };
    const correction = findCorrection(corrections, storeKey, normalizeRawKey(line.rawText));
    if (!correction) return { ...line, ai, appliedCorrection: false, suggestedLocation: null };

    usedIds.add(correction.id);
    const slug =
      correction.categorySlug && knownSlugs.has(correction.categorySlug)
        ? correction.categorySlug
        : null;
    const unit =
      correction.unit && COUNT_UNITS.has(correction.unit) && COUNT_UNITS.has(line.unit)
        ? correction.unit
        : line.unit;
    return {
      ...line,
      name: correction.name,
      categorySlug: slug ?? line.categorySlug,
      isFood: slug !== null || line.isFood,
      unit,
      ai,
      appliedCorrection: true,
      suggestedLocation: correction.location,
    };
  });

  return { lines: out, usedIds: [...usedIds] };
}

/** A line as confirmed, for working out which corrections to save. */
export type ConfirmedLineForCorrections = {
  rawText: string;
  ai: { name: string | null; categorySlug: string | null };
  appliedCorrection: boolean;
  /** The unit the review screen started with. */
  shownUnit: ItemUnit;
  /** Null when the user left the line out. */
  final: {
    name: string;
    categorySlug: string;
    unit: ItemUnit;
    location: Location;
    /** The final category's usual location. */
    defaultLocation: Location;
  } | null;
};

export type CorrectionUpsert = {
  storeKey: string;
  rawKey: string;
  name: string;
  categorySlug: string;
  /** Null = keep whatever unit is saved already. */
  unit: ItemUnit | null;
  /** Null = the category's usual place (clears a saved one). */
  location: Location | null;
};

/**
 * What to save when a receipt is confirmed:
 * - upsert: every included line whose final name or category differs from
 *   the AI's answer, or that's kept somewhere other than its category's usual
 *   place (e.g. bananas in the pantry; one per key, the last line wins). The
 *   location is saved only when it isn't the usual place; the unit only when
 *   the user changed it to a count unit.
 * - remove: lines a correction filled where the user went back to the AI's
 *   answer and the usual place: that correction isn't needed, so it's deleted.
 * Left-out lines teach nothing. Lines whose text normalizes to "" are skipped.
 */
export function planCorrections(
  lines: readonly ConfirmedLineForCorrections[],
  storeName: string | null,
): { upserts: CorrectionUpsert[]; remove: { storeKey: string; rawKey: string }[] } {
  const storeKey = normalizeStoreKey(storeName);
  const upserts = new Map<string, CorrectionUpsert>();
  const remove = new Map<string, { storeKey: string; rawKey: string }>();

  for (const line of lines) {
    if (!line.final) continue;
    const rawKey = normalizeRawKey(line.rawText);
    if (!rawKey) continue;

    const location =
      line.final.location !== line.final.defaultLocation ? line.final.location : null;
    const changed =
      !sameName(line.final.name, line.ai.name) ||
      line.final.categorySlug !== line.ai.categorySlug ||
      location !== null;
    if (changed) {
      remove.delete(rawKey);
      upserts.set(rawKey, {
        storeKey,
        rawKey,
        name: line.final.name,
        categorySlug: line.final.categorySlug,
        unit:
          line.final.unit !== line.shownUnit && COUNT_UNITS.has(line.final.unit)
            ? line.final.unit
            : null,
        location,
      });
    } else if (line.appliedCorrection && !upserts.has(rawKey)) {
      remove.set(rawKey, { storeKey, rawKey });
    }
  }

  return { upserts: [...upserts.values()], remove: [...remove.values()] };
}

/** Turns saved corrections into prompt hints (at most `limit`). */
export function correctionHints(
  corrections: readonly Pick<Correction, "storeKey" | "rawKey" | "name" | "categorySlug">[],
  limit = 20,
): ReceiptHint[] {
  return corrections.slice(0, limit).map((c) => ({
    store: c.storeKey,
    text: c.rawKey,
    name: c.name,
    categorySlug: c.categorySlug,
  }));
}
