import { serve } from "inngest/next";

import { inngest } from "@/inngest/client";
import { functions } from "@/inngest/functions";

// Inngest calls this endpoint to register and run our functions. Requests are
// signed (INNGEST_SIGNING_KEY) in production. src/proxy.ts skips this path.
export const { GET, POST, PUT } = serve({ client: inngest, functions });
