import "server-only";

import { and, asc, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";

import { db } from "@/db";
import { categories, receiptCorrections, receiptLines, receipts } from "@/db/schema";
import type { ParsedReceipt, ReceiptCategory, ReceiptHint } from "@/lib/receipt-ai";
import { applyCorrections, correctionHints } from "@/lib/receipt-corrections";
import { normalizeRawKey, normalizeStoreKey } from "@/lib/receipt-keys";
import { RECEIPTS_BUCKET, receiptFailureMessage, type ReceiptFailure } from "@/lib/receipts";
import { createAdminClient } from "@/lib/supabase/admin";

// Helpers for the background job (src/inngest/functions/parse-receipt.ts).
// The job has no user: it works only on the receipt id from the event and
// uses the household_id / storage_path stored on that row. It uses `db`
// (bypasses RLS) and the admin Storage client, which only jobs may use.

/**
 * Moves an `uploaded` (or, on a retry, `processing`) receipt to `processing`.
 * Returns its storage path, or null if there's nothing to do (unknown id, or
 * it's already parsed/failed/confirmed).
 */
export async function startProcessing(
  receiptId: string,
): Promise<{ storagePath: string; householdId: string } | null> {
  const [row] = await db
    .update(receipts)
    .set({ status: "processing", error: null })
    .where(and(eq(receipts.id, receiptId), inArray(receipts.status, ["uploaded", "processing"])))
    .returning({ storagePath: receipts.storagePath, householdId: receipts.householdId });
  if (!row) return null;
  // Defence in depth: the path must be inside the row's own household folder.
  if (!row.storagePath.startsWith(`${row.householdId}/`)) {
    throw new Error("Receipt storage path doesn't match its household.");
  }
  return { storagePath: row.storagePath, householdId: row.householdId };
}

/** Max saved corrections sent to the AI as hints. */
const MAX_HINTS = 20;

/**
 * Up to 20 of the household's saved corrections, most used (then most
 * recently updated) first, as prompt hints. The store isn't known until the
 * receipt has been read, so these come from all its stores; each hint names
 * its store and the prompt says to use only matching ones.
 */
export async function getCorrectionHints(householdId: string): Promise<ReceiptHint[]> {
  const rows = await db
    .select({
      storeKey: receiptCorrections.storeKey,
      rawKey: receiptCorrections.rawKey,
      name: receiptCorrections.name,
      categorySlug: receiptCorrections.categorySlug,
    })
    .from(receiptCorrections)
    .where(eq(receiptCorrections.householdId, householdId))
    .orderBy(desc(receiptCorrections.timesUsed), desc(receiptCorrections.updatedAt))
    .limit(MAX_HINTS);
  return correctionHints(rows, MAX_HINTS);
}

/** Downloads the photo with the admin client. Null if it isn't there. */
export async function downloadReceiptImage(storagePath: string): Promise<Uint8Array | null> {
  const admin = createAdminClient();
  const { data, error } = await admin.storage.from(RECEIPTS_BUCKET).download(storagePath);
  if (error || !data) {
    const status = (error as { status?: number } | null)?.status;
    if (status === 400 || status === 404) return null; // not found
    throw new Error(`Couldn't download the receipt photo (${status ?? "unknown"}).`);
  }
  return new Uint8Array(await data.arrayBuffer());
}

export async function getReceiptCategories(): Promise<ReceiptCategory[]> {
  return db
    .select({ slug: categories.slug, name: categories.name })
    .from(categories)
    .orderBy(asc(categories.sortOrder), asc(categories.name));
}

/**
 * Saves the parsed lines and marks the receipt `parsed`, in one transaction.
 * Before saving, the household's saved corrections are applied: a line whose
 * (store, normalized text) matches one gets its name/category/unit, is marked
 * applied_correction, and that correction's times_used goes up by one. The
 * AI's own answer is kept in the ai_* columns. Replaces any lines from an
 * earlier attempt. Does nothing unless the receipt is still `processing`, so
 * a retried step never counts a correction twice.
 */
export async function saveParsedReceipt(
  receiptId: string,
  householdId: string,
  parsed: ParsedReceipt,
  meta: { model: string; parseMs: number },
): Promise<{ saved: boolean; corrected: number }> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(receipts)
      .set({
        status: "parsed",
        storeName: parsed.storeName,
        purchaseDate: parsed.purchaseDate,
        model: meta.model,
        parseMs: meta.parseMs,
        error: null,
      })
      .where(
        and(
          eq(receipts.id, receiptId),
          eq(receipts.householdId, householdId),
          eq(receipts.status, "processing"),
        ),
      )
      .returning({ id: receipts.id });
    if (!row) return { saved: false, corrected: 0 };

    // This household's corrections for these lines (this store, or saved
    // without a store). Never another household's.
    const rawKeys = [...new Set(parsed.lines.map((l) => normalizeRawKey(l.rawText)))].filter(Boolean);
    const corrections =
      rawKeys.length === 0
        ? []
        : await tx
            .select({
              id: receiptCorrections.id,
              storeKey: receiptCorrections.storeKey,
              rawKey: receiptCorrections.rawKey,
              name: receiptCorrections.name,
              categorySlug: receiptCorrections.categorySlug,
              unit: receiptCorrections.unit,
              location: receiptCorrections.location,
            })
            .from(receiptCorrections)
            .where(
              and(
                eq(receiptCorrections.householdId, householdId),
                inArray(receiptCorrections.storeKey, [normalizeStoreKey(parsed.storeName), ""]),
                inArray(receiptCorrections.rawKey, rawKeys),
              ),
            );
    const knownSlugs = new Set(
      (await tx.select({ slug: categories.slug }).from(categories)).map((c) => c.slug),
    );
    const { lines, usedIds } = applyCorrections(parsed.lines, parsed.storeName, corrections, knownSlugs);

    await tx.delete(receiptLines).where(eq(receiptLines.receiptId, receiptId));
    if (lines.length > 0) {
      await tx.insert(receiptLines).values(
        lines.map((line) => ({
          receiptId,
          position: line.position,
          rawText: line.rawText,
          name: line.name,
          categorySlug: line.categorySlug,
          quantity: line.quantity,
          unit: line.unit,
          priceCents: line.priceCents,
          isFood: line.isFood,
          confidence: line.confidence,
          aiName: line.ai.name,
          aiCategorySlug: line.ai.categorySlug,
          aiQuantity: line.ai.quantity,
          aiIsFood: line.ai.isFood,
          appliedCorrection: line.appliedCorrection,
          suggestedLocation: line.suggestedLocation,
        })),
      );
    }
    if (usedIds.length > 0) {
      await tx
        .update(receiptCorrections)
        .set({ timesUsed: sql`${receiptCorrections.timesUsed} + 1` })
        .where(
          and(
            eq(receiptCorrections.householdId, householdId),
            inArray(receiptCorrections.id, usedIds),
          ),
        );
    }
    return { saved: true, corrected: lines.filter((l) => l.appliedCorrection).length };
  });
}

/** Marks the receipt failed with a friendly message (never raw error text). */
export async function markReceiptFailed(receiptId: string, failure: ReceiptFailure) {
  await db
    .update(receipts)
    .set({ status: "failed", error: receiptFailureMessage(failure) })
    .where(and(eq(receipts.id, receiptId), inArray(receipts.status, ["uploaded", "processing"])));
}

// ------------------------------------------------------- photo deletion
//
// Receipt photos can show card digits and addresses, so they're deleted as
// soon as they're no longer needed: right after the receipt is confirmed
// (receipt/confirmed → delete-receipt-image), and by the daily cleanup for
// receipts never confirmed. The receipt row and its lines stay.

/** Unconfirmed receipts (parsed / failed) keep their photo this long, for "Try again". */
export const UNCONFIRMED_IMAGE_DAYS = 7;

type PhotoRow = { id: string; householdId: string; storagePath: string };

/** Deletes these receipts' photos (one Storage call) and records it. */
async function deletePhotos(rows: PhotoRow[]): Promise<number> {
  // Defence in depth: only paths inside the row's own household folder.
  const safe = rows.filter((r) => r.storagePath.startsWith(`${r.householdId}/`));
  if (safe.length === 0) return 0;

  const admin = createAdminClient();
  const { error } = await admin.storage
    .from(RECEIPTS_BUCKET)
    .remove(safe.map((r) => r.storagePath));
  // A photo that's already gone isn't an error (remove() skips missing files).
  if (error) throw new Error(`Couldn't delete receipt photos (${error.message}).`);

  await db
    .update(receipts)
    .set({ imageDeletedAt: new Date() })
    .where(inArray(receipts.id, safe.map((r) => r.id)));
  return safe.length;
}

/** After a confirm: deletes that receipt's photo (only if it's confirmed). */
export async function deleteConfirmedReceiptImage(receiptId: string): Promise<boolean> {
  const rows = await db
    .select({ id: receipts.id, householdId: receipts.householdId, storagePath: receipts.storagePath })
    .from(receipts)
    .where(
      and(
        eq(receipts.id, receiptId),
        eq(receipts.status, "confirmed"),
        isNull(receipts.imageDeletedAt),
      ),
    );
  return (await deletePhotos(rows)) > 0;
}

/**
 * Photos the daily cleanup deletes: receipts never confirmed (parsed or
 * failed, or abandoned while uploading or reading) created more than 7 days
 * ago, plus any confirmed receipt whose
 * photo is somehow still there (e.g. the delete event couldn't be sent).
 */
export async function findStaleReceiptImages(limit: number): Promise<PhotoRow[]> {
  return db
    .select({ id: receipts.id, householdId: receipts.householdId, storagePath: receipts.storagePath })
    .from(receipts)
    .where(
      and(
        isNull(receipts.imageDeletedAt),
        or(
          and(
            // Every unconfirmed state, including abandoned uploads and
            // receipts stuck reading: no photo outlives 7 days unconfirmed.
            inArray(receipts.status, ["uploading", "uploaded", "processing", "parsed", "failed"]),
            // A constant, not user input.
            lt(receipts.createdAt, sql.raw(`now() - interval '${UNCONFIRMED_IMAGE_DAYS} days'`)),
          ),
          eq(receipts.status, "confirmed"),
        ),
      ),
    )
    .orderBy(asc(receipts.createdAt))
    .limit(limit);
}

export async function deleteReceiptImages(rows: PhotoRow[]): Promise<number> {
  return deletePhotos(rows);
}
