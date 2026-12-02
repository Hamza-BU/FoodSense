// Types shared by every receipt AI provider. Pure (no SDKs), so the
// normalizer and its tests can use them.

import type { ItemUnit } from "@/db/constants";
import type { CalendarDate } from "@/lib/expiry";

/** One of our categories, as the model sees it. */
export type ReceiptCategory = { slug: string; name: string };

/** A line this household corrected before, sent to the model as a hint. */
export type ReceiptHint = { store: string; text: string; name: string; categorySlug: string | null };

/** A receipt line after validation and normalization. */
export type ParsedReceiptLine = {
  /** Order on the receipt, from 0. */
  position: number;
  rawText: string;
  name: string | null;
  /** One of our category slugs, or null. */
  categorySlug: string | null;
  quantity: number;
  unit: ItemUnit;
  /** Line total in cents (negative for discounts), or null if unreadable. */
  priceCents: number | null;
  isFood: boolean;
  /** 0–1. */
  confidence: number;
};

export type ParsedReceipt = {
  storeName: string | null;
  purchaseDate: CalendarDate | null;
  lines: ParsedReceiptLine[];
};

/** What every provider implements. One file per provider (gemini.ts, …). */
export type ReceiptParser = {
  /** e.g. "gemini" */
  provider: string;
  /** The model id it will use, e.g. "gemini-3.5-flash-lite". */
  model: string;
  /**
   * Reads a receipt photo. Returns the model's raw JSON (unvalidated: the
   * caller runs normalizeReceipt) and which model answered (a provider may
   * fall back to another model when the first is overloaded). Throws
   * ReceiptAiError for known failures.
   */
  readReceipt(input: {
    image: Uint8Array;
    mimeType: "image/jpeg";
    prompt: string;
    /** JSON Schema for structured output (see receiptJsonSchema). */
    jsonSchema: Record<string, unknown>;
  }): Promise<{ raw: unknown; model: string }>;
};

/**
 * Known failure kinds. The background job decides retries from these:
 * rate_limited → retry after a delay; unavailable / bad_response → retry;
 * rejected / not_configured → give up.
 */
export type ReceiptAiErrorKind =
  | "rate_limited"
  | "unavailable"
  | "bad_response"
  | "rejected"
  | "not_configured";

export class ReceiptAiError extends Error {
  readonly kind: ReceiptAiErrorKind;
  /** For rate_limited: how long the provider asked us to wait, if it said. */
  readonly retryAfterMs: number | null;

  constructor(
    kind: ReceiptAiErrorKind,
    message: string,
    options: { retryAfterMs?: number | null; cause?: unknown } = {},
  ) {
    super(message, { cause: options.cause });
    this.name = "ReceiptAiError";
    this.kind = kind;
    this.retryAfterMs = options.retryAfterMs ?? null;
  }
}
