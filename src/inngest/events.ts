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

/**
 * An item of this category was used or wasted in this location (or such an
 * action was undone): recompute the household's learned shelf life for it.
 * Carries only which row to recompute; the job reads everything else from
 * the database. Sent by requestShelfLifeUpdate() (src/lib/shelf-life-events.ts).
 */
export const shelfLifeObserve = eventType("foodsense/shelf-life.observe", {
  schema: z.object({
    householdId: z.uuid(),
    categorySlug: z.string().min(1).max(100),
    location: z.enum(["fridge", "freezer", "pantry"]),
  }),
});

/**
 * A fridge photo is in Storage and ready to read. Sent by finishFridgeScan /
 * retryFridgeScan. Only the id: the job uses the row's household_id,
 * storage_path and location.
 */
export const fridgeScanUploaded = eventType("fridge-scan/uploaded", {
  schema: z.object({ scanId: z.uuid() }),
});

/** A fridge scan was confirmed or cancelled: delete its photo. Only the id. */
export const fridgeScanFinished = eventType("fridge-scan/finished", {
  schema: z.object({ scanId: z.uuid() }),
});
