import { eventType } from "inngest";
import { z } from "zod";

// Events sent from request code (server actions) to background jobs.

/**
 * A receipt photo is in Storage and ready to read. Sent by
 * finishReceiptUpload / retryReceipt. Only carries the id: the job loads the
 * row and uses ITS household_id and storage_path.
 */
export const receiptUploaded = eventType("receipt/uploaded", {
  schema: z.object({ receiptId: z.uuid() }),
});

/**
 * A receipt was confirmed (its items are in the inventory). Sent by
 * confirmReceipt; the job deletes the photo. Only carries the id.
 */
export const receiptConfirmed = eventType("receipt/confirmed", {
  schema: z.object({ receiptId: z.uuid() }),
});
