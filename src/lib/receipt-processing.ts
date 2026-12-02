import "server-only";

import { and, asc, eq, inArray } from "drizzle-orm";

import { db } from "@/db";
import { categories, receiptLines, receipts } from "@/db/schema";
import type { ParsedReceipt, ReceiptCategory } from "@/lib/receipt-ai";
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
export async function startProcessing(receiptId: string): Promise<{ storagePath: string } | null> {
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
  return { storagePath: row.storagePath };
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
 * Replaces any lines from an earlier attempt. Does nothing unless the receipt
 * is still `processing`.
 */
export async function saveParsedReceipt(
  receiptId: string,
  parsed: ParsedReceipt,
  meta: { model: string; parseMs: number },
): Promise<boolean> {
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
      .where(and(eq(receipts.id, receiptId), eq(receipts.status, "processing")))
      .returning({ id: receipts.id });
    if (!row) return false;

    await tx.delete(receiptLines).where(eq(receiptLines.receiptId, receiptId));
    if (parsed.lines.length > 0) {
      await tx.insert(receiptLines).values(
        parsed.lines.map((line) => ({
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
        })),
      );
    }
    return true;
  });
}

/** Marks the receipt failed with a friendly message (never raw error text). */
export async function markReceiptFailed(receiptId: string, failure: ReceiptFailure) {
  await db
    .update(receipts)
    .set({ status: "failed", error: receiptFailureMessage(failure) })
    .where(and(eq(receipts.id, receiptId), inArray(receipts.status, ["uploaded", "processing"])));
}
