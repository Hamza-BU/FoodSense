import { expiryCheck } from "./expiry-check";
import { parseReceipt } from "./parse-receipt";

// Every Inngest function, served by src/app/api/inngest/route.ts.
export const functions = [expiryCheck, parseReceipt];
