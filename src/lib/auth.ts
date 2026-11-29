import "server-only";

import { redirect } from "next/navigation";
import { connection } from "next/server";
import { cache } from "react";

import { createClient } from "@/lib/supabase/server";

export type CurrentUser = {
  id: string;
  email: string | null;
};

// The logged-in user, or null. Verifies the session JWT with getClaims()
// (never getSession(), which trusts the cookie without checking it).
// Wrapped in React cache() so multiple calls in one request share one check.
// Reads cookies, so callers must render inside a <Suspense> boundary.
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  // Mark this as request-time work. Supabase checks token expiry with
  // Date.now(), which Cache Components forbids during prerendering otherwise.
  await connection();
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data?.claims?.sub) return null;

  const { sub, email } = data.claims;
  return { id: sub, email: typeof email === "string" ? email : null };
});

// Same as getCurrentUser(), but redirects to /login when nobody is logged in.
export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}
