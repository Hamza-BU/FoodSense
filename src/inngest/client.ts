import { Inngest } from "inngest";

// The Inngest client. Functions live in src/inngest/functions/ and are served
// from /api/inngest (src/app/api/inngest/route.ts).
//
// `npm run dev` talks to the local Inngest dev server (`npm run inngest:dev`)
// and needs no keys. Everywhere else the SDK decides from the environment:
// cloud mode with INNGEST_EVENT_KEY / INNGEST_SIGNING_KEY (production), or the
// dev server when INNGEST_DEV=1 is set (e.g. testing push with `npm start`).
export const inngest = new Inngest({
  id: "foodsense",
  // Leave it undefined outside `next dev` so INNGEST_DEV can decide.
  isDev: process.env.NODE_ENV === "development" ? true : undefined,
});
