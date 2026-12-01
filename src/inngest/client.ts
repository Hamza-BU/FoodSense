import { Inngest } from "inngest";

// The Inngest client. Functions live in src/inngest/functions/ and are served
// from /api/inngest (src/app/api/inngest/route.ts).
//
// `npm run dev` talks to the local Inngest dev server (`npm run inngest:dev`)
// and needs no keys. Everywhere else (production) the SDK runs in cloud mode
// and reads INNGEST_EVENT_KEY / INNGEST_SIGNING_KEY from the environment.
export const inngest = new Inngest({
  id: "foodsense",
  isDev: process.env.NODE_ENV === "development",
});
