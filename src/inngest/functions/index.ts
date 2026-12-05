import { expiryCheck } from "./expiry-check";
import { cleanupFridgeScanPhotos, deleteFridgeScanPhoto, parseFridgeScan } from "./fridge-scan";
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
  parseFridgeScan,
  deleteFridgeScanPhoto,
  cleanupFridgeScanPhotos,
];
