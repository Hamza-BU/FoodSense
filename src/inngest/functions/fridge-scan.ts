import { NonRetriableError, RetryAfterError } from "inngest";
import { z } from "zod";

import { inngest } from "@/inngest/client";
import { fridgeScanFinished, fridgeScanUploaded } from "@/inngest/events";
import { FridgeAiError, readFridgePhoto } from "@/lib/fridge-ai";
import type { FridgeScanFailure } from "@/lib/fridge-scan";
import {
  deleteFinishedScanPhoto,
  deleteScanPhotos,
  downloadScanImage,
  findStaleScanPhotos,
  getScanCategories,
  getTrackedNames,
  markScanFailed,
  saveScanResult,
  startScanProcessing,
} from "@/lib/fridge-scan-processing";

// Fridge scans (src/lib/fridge-scan.ts). Same shape as parse-receipt.ts:
//
//   fridge-scan/uploaded { scanId }
//     → mark-processing (uploaded → processing; the row's path + location)
//     → read-photo      (admin download + readFridgePhoto)
//     → save-suggestions (match against the location's active items; ready)
//
// Only the scan id comes from the event. Thrown errors carry a failure CODE
// as their message, never raw error text; onFailure stores the friendly text.

/** Target: a normal photo read in under 15 s. */
const PARSE_TARGET_MS = 15_000;
const UNAVAILABLE_RETRY_MS = 10_000;
const BAD_RESPONSE_RETRY_MS = 3_000;

const FAILURE_CODES = new Set<FridgeScanFailure>([
  "too_dark",
  "blurry",
  "no_food",
  "rate_limited",
  "ai_busy",
  "image_missing",
  "not_configured",
  "unknown",
]);

function failureFromMessage(message: string | undefined): FridgeScanFailure {
  return message && FAILURE_CODES.has(message as FridgeScanFailure)
    ? (message as FridgeScanFailure)
    : "unknown";
}

export const parseFridgeScan = inngest.createFunction(
  {
    id: "parse-fridge-scan",
    name: "Read a fridge photo",
    triggers: [fridgeScanUploaded],
    retries: 4,
    // Shares the free-tier AI limits with receipts: few at once, the rest queue.
    concurrency: { limit: 2 },
    throttle: { limit: 8, period: "1m" },
    onFailure: async ({ event, error }) => {
      const original = z
        .object({ data: z.object({ scanId: z.uuid() }) })
        .safeParse(event.data.event);
      if (!original.success) return;
      const failure = failureFromMessage(error.message);
      console.warn(`[FoodSense] fridge scan ${original.data.data.scanId} failed: ${failure}`);
      await markScanFailed(original.data.data.scanId, failure);
    },
  },
  async ({ event, step }) => {
    const { scanId } = event.data;

    const started = await step.run("mark-processing", () => startScanProcessing(scanId));
    if (!started) return { scanId, skipped: true };

    const reading = await step.run("read-photo", async () => {
      const image = await downloadScanImage(started.storagePath);
      if (!image) throw new NonRetriableError("image_missing");
      const [categories, tracked] = await Promise.all([
        getScanCategories(),
        getTrackedNames(started.householdId, started.location),
      ]);
      try {
        const read = await readFridgePhoto(image, categories, started.location, tracked);
        const log = read.parseMs > PARSE_TARGET_MS ? console.warn : console.info;
        log(
          `[FoodSense] fridge scan ${scanId} read by ${read.model} in ${read.parseMs} ms ` +
            `(${read.detections.length} items, quality ${read.imageQuality}; target < ${PARSE_TARGET_MS} ms)`,
        );
        return read;
      } catch (error) {
        if (!(error instanceof FridgeAiError)) throw error;
        console.warn(`[FoodSense] fridge scan ${scanId}: ${error.kind} (${error.message})`);
        switch (error.kind) {
          case "rate_limited":
            throw new RetryAfterError("rate_limited", error.retryAfterMs ?? 30_000);
          case "not_configured":
            throw new NonRetriableError("not_configured");
          case "rejected":
            throw new NonRetriableError("unknown");
          case "unavailable":
            throw new RetryAfterError("ai_busy", UNAVAILABLE_RETRY_MS);
          default:
            throw new RetryAfterError("unknown", BAD_RESPONSE_RETRY_MS);
        }
      }
    });

    if (reading.detections.length === 0) {
      const failure: FridgeScanFailure =
        reading.imageQuality === "too_dark"
          ? "too_dark"
          : reading.imageQuality === "blurry"
            ? "blurry"
            : "no_food";
      await step.run("mark-nothing-found", () => markScanFailed(scanId, failure));
      return { scanId, model: reading.model, parseMs: reading.parseMs, items: 0, failure };
    }

    const saved = await step.run("save-suggestions", () =>
      saveScanResult(scanId, started.householdId, started.location, reading, {
        model: reading.model,
        parseMs: reading.parseMs,
      }),
    );
    return { scanId, model: reading.model, parseMs: reading.parseMs, ...saved };
  },
);

/** Right after a confirm or cancel: delete that scan's photo. */
export const deleteFridgeScanPhoto = inngest.createFunction(
  {
    id: "delete-fridge-scan-photo",
    name: "Delete a finished fridge scan's photo",
    triggers: [fridgeScanFinished],
    retries: 4,
  },
  async ({ event, step }) => {
    const deleted = await step.run("delete-photo", () => deleteFinishedScanPhoto(event.data.scanId));
    return { scanId: event.data.scanId, deleted };
  },
);

const BATCH_SIZE = 100;
const MAX_BATCHES = 20;

/** Hourly: unconfirmed photos older than 24 hours, and any finished scan's photo still there. */
export const cleanupFridgeScanPhotos = inngest.createFunction(
  {
    id: "cleanup-fridge-scan-photos",
    name: "Delete old fridge photos",
    triggers: [{ cron: "20 * * * *" }],
    retries: 2,
  },
  async ({ step }) => {
    let deleted = 0;
    for (let batch = 1; batch <= MAX_BATCHES; batch++) {
      const count = await step.run(`delete-batch-${batch}`, async () => {
        const rows = await findStaleScanPhotos(BATCH_SIZE);
        return rows.length === 0 ? 0 : deleteScanPhotos(rows);
      });
      deleted += count;
      if (count < BATCH_SIZE) break;
    }
    if (deleted > 0) console.info(`[FoodSense] deleted ${deleted} old fridge photos`);
    return { deleted };
  },
);
