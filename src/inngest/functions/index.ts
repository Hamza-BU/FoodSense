import { expiryCheck } from "./expiry-check";

// Every Inngest function, served by src/app/api/inngest/route.ts.
export const functions = [expiryCheck];
