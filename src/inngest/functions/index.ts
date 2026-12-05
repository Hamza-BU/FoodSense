import { expiryCheck } from "./expiry-check";
import { parseReceipt } from "./parse-receipt";
import { cleanupReceiptImages, deleteReceiptImage } from "./receipt-images";
import { nightlyShelfLife, observeShelfLife } from "./shelf-life";

// Every Inngest function, served by src/app/api/inngest/route.ts.
export const functions = [
  expiryCheck,
  parseReceipt,
  deleteReceiptImage,
  cleanupReceiptImages,
  observeShelfLife,
  nightlyShelfLife,
];
