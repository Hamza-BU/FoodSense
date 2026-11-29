// Reads the Supabase env vars and fails loudly if either is missing.
// Next.js inlines NEXT_PUBLIC_* values at build time only when they are
// referenced directly (process.env.NAME), so each one is read by name here.

export function getSupabaseEnv(): { url: string; publishableKey: string } {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  const missing: string[] = [];
  if (!url) missing.push("NEXT_PUBLIC_SUPABASE_URL");
  if (!publishableKey) missing.push("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");

  if (!url || !publishableKey) {
    throw new Error(
      `Missing Supabase environment variable(s): ${missing.join(", ")}. ` +
        "Set them in .env.local (see .env.example; values are in the Supabase " +
        "dashboard under Project Settings → API Keys), then restart the dev server.",
    );
  }

  return { url, publishableKey };
}
