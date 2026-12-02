// Receipt values shared by the server, the background job and client
// components. Pure: no database, no SDKs.

import type { ItemUnit } from "@/db/constants";
import type { Location } from "@/lib/expiry";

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

/**
 * A receipt still "reading" after this long counts as stuck (e.g. the event
 * was sent while the job runner was down), and "Try again" may restart it.
 * Longer than the job's own retries take (about a minute; a few with 429s).
 */
export const STUCK_READING_MS = 3 * 60_000;

/** Statuses where the page stops polling. */
export function isReceiptSettled(status: ReceiptStatus): boolean {
  return status === "parsed" || status === "failed" || status === "confirmed" || status === "uploading";
}

/** Why reading a receipt failed. Stored as a friendly message, never raw errors. */
export type ReceiptFailure =
  | "rate_limited"
  | "ai_busy"
  | "image_missing"
  | "no_items"
  | "not_configured"
  | "unknown";

const FAILURE_MESSAGES: Record<ReceiptFailure, string> = {
  rate_limited: "We're reading a lot of receipts right now. Please try again in a minute.",
  ai_busy:
    "The receipt reader (Google Gemini) is overloaded right now. Please try again in a few minutes.",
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
  /** ISO timestamp, once confirmed. */
  confirmedAt: string | null;
  /** How many lines were added to the inventory (when confirmed). */
  addedCount: number;
  lines: ReceiptLineView[];
};

export type ReceiptLineView = {
  id: string;
  rawText: string;
  name: string | null;
  categorySlug: string | null;
  quantity: number;
  unit: ItemUnit;
  priceCents: number | null;
  isFood: boolean;
  confidence: number;
  /** Filled from a saved correction ("remembered"). */
  appliedCorrection: boolean;
  /** A remembered location; null = the category's usual place. */
  suggestedLocation: Location | null;
};
