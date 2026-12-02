import { inngest } from "@/inngest/client";
import { receiptConfirmed } from "@/inngest/events";
import {
  deleteConfirmedReceiptImage,
  deleteReceiptImages,
  findStaleReceiptImages,
} from "@/lib/receipt-processing";

// Receipt photos can show card digits and addresses, so they don't outlive
// their use. Both jobs delete only the photo in Storage; the receipt row and
// its lines stay. Paths come from the receipts rows, never from event data.

/** Right after a confirm: delete that receipt's photo. */
export const deleteReceiptImage = inngest.createFunction(
  {
    id: "delete-receipt-image",
    name: "Delete a confirmed receipt's photo",
    triggers: [receiptConfirmed],
    retries: 4,
  },
  async ({ event, step }) => {
    const deleted = await step.run("delete-photo", () =>
      deleteConfirmedReceiptImage(event.data.receiptId),
    );
    return { receiptId: event.data.receiptId, deleted };
  },
);

/** Photos per Storage call / step. */
const BATCH_SIZE = 100;
/** Safety limit per run; anything left goes in tomorrow's run. */
const MAX_BATCHES = 20;

/**
 * Daily at 03:30 UTC: photos of receipts never confirmed (parsed or failed)
 * after 7 days, plus any confirmed receipt whose photo is still there.
 */
export const cleanupReceiptImages = inngest.createFunction(
  {
    id: "cleanup-receipt-images",
    name: "Delete old receipt photos",
    triggers: [{ cron: "30 3 * * *" }],
    retries: 2,
  },
  async ({ step }) => {
    let deleted = 0;
    for (let batch = 1; batch <= MAX_BATCHES; batch++) {
      const count = await step.run(`delete-batch-${batch}`, async () => {
        const rows = await findStaleReceiptImages(BATCH_SIZE);
        return rows.length === 0 ? 0 : deleteReceiptImages(rows);
      });
      deleted += count;
      if (count < BATCH_SIZE) break;
    }
    if (deleted > 0) console.info(`[FoodSense] deleted ${deleted} old receipt photos`);
    return { deleted };
  },
);
