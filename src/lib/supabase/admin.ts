import "server-only";

import { createClient } from "@supabase/supabase-js";

import { getSupabaseEnv } from "./env";

// Admin Supabase client, authenticated with the SECRET key. It bypasses every
// RLS policy (including Storage's), so:
//
//   RULE: use it ONLY in background jobs (src/inngest/functions/), never in
//   Server Components, Server Actions, Route Handlers or client code.
//
// Request code uses the user's own client (@/lib/supabase/server), which RLS
// limits to what that user may do. Jobs have no user, so they use this, and
// must scope everything themselves (e.g. use the household_id stored on the
// row, never one from an event).
//
// Create one per job run; it keeps no session.
export function createAdminClient() {
  const { url } = getSupabaseEnv();
  const secretKey = process.env.SUPABASE_SECRET_KEY;
  if (!secretKey) {
    throw new Error(
      "Missing SUPABASE_SECRET_KEY. Set it in .env.local (Supabase dashboard → " +
        "Project Settings → API Keys → Secret keys). Server only: never NEXT_PUBLIC_.",
    );
  }
  return createClient(url, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
