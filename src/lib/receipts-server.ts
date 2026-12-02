import "server-only";

import { and, asc, eq } from "drizzle-orm";

import { db } from "@/db";
import { householdMembers, receiptLines, receipts, type Receipt } from "@/db/schema";
import type { ReceiptView } from "@/lib/receipts";

// Receipt data access for request code (pages, server actions).
// The background job has its own helpers in receipt-processing.ts.

/**
 * The receipt, if it exists and the user is a member of ITS household;
 * otherwise null (a missing receipt and someone else's look the same).
 */
export async function getReceiptForUser(
  userId: string,
  receiptId: string,
): Promise<Receipt | null> {
  const [row] = await db
    .select({ receipt: receipts })
    .from(receipts)
    .innerJoin(
      householdMembers,
      and(
        eq(householdMembers.householdId, receipts.householdId),
        eq(householdMembers.userId, userId),
      ),
    )
    .where(eq(receipts.id, receiptId))
    .limit(1);
  return row?.receipt ?? null;
}

/** The receipt page's data, for a receipt the user may see (else null). */
export async function getReceiptView(
  userId: string,
  receiptId: string,
): Promise<ReceiptView | null> {
  const receipt = await getReceiptForUser(userId, receiptId);
  if (!receipt) return null;

  const rows =
    receipt.status === "parsed" || receipt.status === "confirmed"
      ? await db
          .select({
            id: receiptLines.id,
            rawText: receiptLines.rawText,
            name: receiptLines.name,
            categorySlug: receiptLines.categorySlug,
            quantity: receiptLines.quantity,
            unit: receiptLines.unit,
            priceCents: receiptLines.priceCents,
            isFood: receiptLines.isFood,
            confidence: receiptLines.confidence,
            appliedCorrection: receiptLines.appliedCorrection,
            suggestedLocation: receiptLines.suggestedLocation,
            finalIncluded: receiptLines.finalIncluded,
          })
          .from(receiptLines)
          .where(eq(receiptLines.receiptId, receipt.id))
          .orderBy(asc(receiptLines.position))
      : [];
  const lines = rows.map((row) => ({
    id: row.id,
    rawText: row.rawText,
    name: row.name,
    categorySlug: row.categorySlug,
    quantity: row.quantity,
    unit: row.unit,
    priceCents: row.priceCents,
    isFood: row.isFood,
    confidence: row.confidence,
    appliedCorrection: row.appliedCorrection,
    suggestedLocation: row.suggestedLocation,
  }));

  return {
    id: receipt.id,
    status: receipt.status,
    storeName: receipt.storeName,
    purchaseDate: receipt.purchaseDate,
    error: receipt.status === "failed" ? receipt.error : null,
    confirmedAt: receipt.confirmedAt?.toISOString() ?? null,
    addedCount: rows.filter((row) => row.finalIncluded === true).length,
    lines,
  };
}
