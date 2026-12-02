// Receipt values shared by the server, the background job and client
// components. Pure: no database, no SDKs.

import type { ItemUnit } from "@/db/constants";

/** The private Storage bucket for receipt photos. Never public. */
export const RECEIPTS_BUCKET = "receipts";

/** Where a receipt's photo lives in the bucket. */
export function receiptStoragePath(householdId: string, receiptId: string): string {
  return `${householdId}/${receiptId}.jpg`;
}

export type ReceiptStatus =
  | "uploading"
  | "uploaded"
  | "processing"
  | "parsed"
  | "failed"
  | "confirmed";

/** Statuses where the page stops polling. */
export function isReceiptSettled(status: ReceiptStatus): boolean {
  return status === "parsed" || status === "failed" || status === "confirmed" || status === "uploading";
}

/** Why reading a receipt failed. Stored as a friendly message, never raw errors. */
export type ReceiptFailure =
  | "rate_limited"
  | "image_missing"
  | "no_items"
  | "not_configured"
  | "unknown";

const FAILURE_MESSAGES: Record<ReceiptFailure, string> = {
  rate_limited: "We're reading a lot of receipts right now. Please try again in a minute.",
  image_missing: "We couldn't find the photo of this receipt. Please take it again.",
  no_items:
    "We couldn't read any items on this receipt. Try a sharper photo, flat and in good light.",
  not_configured: "Receipt scanning isn't set up yet. Please add your items manually for now.",
  unknown: "Something went wrong while reading this receipt. Please try again.",
};

/** The message to store/show for a failure code (unknown codes → generic). */
export function receiptFailureMessage(code: string): string {
  return Object.hasOwn(FAILURE_MESSAGES, code)
    ? FAILURE_MESSAGES[code as ReceiptFailure]
    : FAILURE_MESSAGES.unknown;
}

/** What the receipt page shows. Built on the server for one receipt. */
export type ReceiptView = {
  id: string;
  status: ReceiptStatus;
  storeName: string | null;
  purchaseDate: string | null;
  /** Friendly message when failed. */
  error: string | null;
  lines: ReceiptLineView[];
};

export type ReceiptLineView = {
  id: string;
  rawText: string;
  name: string | null;
  categoryName: string | null;
  quantity: number;
  unit: ItemUnit;
  priceCents: number | null;
  isFood: boolean;
  confidence: number;
};
