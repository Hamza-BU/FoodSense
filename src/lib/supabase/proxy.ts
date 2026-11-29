import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { getSupabaseEnv } from "./env";

// Refreshes the Supabase auth session on each request and writes any updated
// auth cookies to both the request (for Server Components) and the response
// (for the browser). Called from src/proxy.ts.
export async function updateSession(request: NextRequest) {
  const { url, publishableKey } = getSupabaseEnv();

  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(url, publishableKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) =>
          request.cookies.set(name, value),
        );
        supabaseResponse = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          supabaseResponse.cookies.set(name, value, options),
        );
        // Cache-Control / Expires / Pragma so CDNs never cache a response
        // that carries someone's auth cookies.
        Object.entries(headers).forEach(([key, value]) =>
          supabaseResponse.headers.set(key, value),
        );
      },
    },
  });

  // Don't run code between createServerClient and getClaims(): it can make
  // sessions end unexpectedly. getClaims() validates the JWT and triggers a
  // token refresh when needed. Never trust getSession() on the server.
  await supabase.auth.getClaims();

  // Return supabaseResponse as-is. If you build a different response, copy its
  // cookies and cache headers over first, or the refreshed session is lost.
  return supabaseResponse;
}
