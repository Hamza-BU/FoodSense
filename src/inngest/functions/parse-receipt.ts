import { NonRetriableError, RetryAfterError } from "inngest";
import { z } from "zod";

import { inngest } from "@/inngest/client";
import { receiptUploaded } from "@/inngest/events";
import { parseReceiptImage, ReceiptAiError } from "@/lib/receipt-ai";
import {
  downloadReceiptImage,
  getCorrectionHints,
  getReceiptCategories,
  markReceiptFailed,
  saveParsedReceipt,
  startProcessing,
} from "@/lib/receipt-processing";
import type { ReceiptFailure } from "@/lib/receipts";

// Reads an uploaded receipt photo with AI and saves its lines.
//
//   receipt/uploaded { receiptId }
//     → mark-processing (uploaded → processing; gets the row's storage_path)
//     → read-receipt   (download with the admin client, parseReceiptImage,
//                       with the household's saved corrections as hints)
//     → save-lines     (saved corrections applied to matching lines, then
//                       receipt_lines + store/date, status parsed)
//
// Only the receipt id comes from the event; the household and the photo path
// come from the receipts row. Errors thrown from here carry a failure CODE as
// their message (see ReceiptFailure), never raw error text: onFailure turns
// it into the friendly message stored on the receipt.

/** Target: a 15-item receipt read in under 15 s. Slower reads are logged as warnings. */
const PARSE_TARGET_MS = 15_000;

/** Retry delays while the user waits (instead of Inngest's default backoff). */
const UNAVAILABLE_RETRY_MS = 10_000;
const BAD_RESPONSE_RETRY_MS = 3_000;

const FAILURE_CODES = new Set<ReceiptFailure>([
  "rate_limited",
  "ai_busy",
  "image_missing",
  "no_items",
  "not_configured",
  "unknown",
]);

function failureFromMessage(message: string | undefined): ReceiptFailure {
  return message && FAILURE_CODES.has(message as ReceiptFailure)
    ? (message as ReceiptFailure)
    : "unknown";
}

export const parseReceipt = inngest.createFunction(
  {
    id: "parse-receipt",
    name: "Read a receipt",
    triggers: [receiptUploaded],
    // Each step retries up to 4 times. AI errors set their own short delays
    // (RetryAfterError below); anything else uses Inngest's backoff.
    retries: 4,
    // Stay inside the AI provider's free-tier rate limits: at most 2 receipts
    // being read at once, and at most 8 started per minute (the rest queue).
    concurrency: { limit: 2 },
    throttle: { limit: 8, period: "1m" },
    // After the last retry: mark the receipt failed with a friendly message.
    onFailure: async ({ event, error }) => {
      const original = z
        .object({ data: z.object({ receiptId: z.uuid() }) })
        .safeParse(event.data.event);
      if (!original.success) return;
      const failure = failureFromMessage(error.message);
      console.warn(`[FoodSense] receipt ${original.data.data.receiptId} failed: ${failure}`);
      await markReceiptFailed(original.data.data.receiptId, failure);
    },
  },
  async ({ event, step }) => {
    const { receiptId } = event.data;

    const started = await step.run("mark-processing", () => startProcessing(receiptId));
    if (!started) return { receiptId, skipped: true };

    const result = await step.run("read-receipt", async () => {
      const image = await downloadReceiptImage(started.storagePath);
      if (!image) throw new NonRetriableError("image_missing");
      const [categories, hints] = await Promise.all([
        getReceiptCategories(),
        getCorrectionHints(started.householdId),
      ]);
      try {
        const read = await parseReceiptImage(image, categories, hints);
        // Logged inside the step: code outside steps re-runs (and would log
        // again) every time Inngest resumes the function for the next step.
        const log = read.parseMs > PARSE_TARGET_MS ? console.warn : console.info;
        log(
          `[FoodSense] receipt ${receiptId} read by ${read.model} in ${read.parseMs} ms ` +
            `(${read.receipt.lines.length} lines; target < ${PARSE_TARGET_MS} ms for 15 items)`,
        );
        return read;
      } catch (error) {
        if (!(error instanceof ReceiptAiError)) throw error;
        console.warn(`[FoodSense] receipt ${receiptId}: ${error.kind} (${error.message})`);
        switch (error.kind) {
          case "rate_limited":
            // 429: wait as long as the provider asked (or 30 s), then retry.
            throw new RetryAfterError("rate_limited", error.retryAfterMs ?? 30_000);
          case "not_configured":
            throw new NonRetriableError("not_configured");
          case "rejected":
            throw new NonRetriableError("unknown");
          case "unavailable":
            // Overloaded (503) even after the provider's own quick retry and
            // fallback models. Someone is watching "Reading your receipt…",
            // so retry soon rather than with Inngest's growing default backoff
            // (minutes): 4 retries ≈ 1 minute in total, then "busy, try again".
            throw new RetryAfterError("ai_busy", UNAVAILABLE_RETRY_MS);
          default:
            // bad_response (invalid JSON): usually fine on a second try.
            throw new RetryAfterError("unknown", BAD_RESPONSE_RETRY_MS);
        }
      }
    });

    const { receipt, model, parseMs } = result;

    if (receipt.lines.length === 0) {
      await step.run("mark-no-items", () => markReceiptFailed(receiptId, "no_items"));
      return { receiptId, model, parseMs, lines: 0 };
    }

    const saved = await step.run("save-lines", () =>
      saveParsedReceipt(receiptId, started.householdId, receipt, { model, parseMs }),
    );
    return { receiptId, model, parseMs, lines: receipt.lines.length, remembered: saved.corrected };
  },
);
