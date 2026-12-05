import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { getSupabaseEnv } from "./env";

// Logged-in-only pages: everything in the (app) route group plus /onboarding.
// Route groups don't appear in the URL, so list each top-level path here.
// Add new app sections to this list. Never add /email: the unsubscribe link
// (/email/unsubscribe) must work logged out (its signed token is the proof).
const PROTECTED_PREFIXES = [
  "/inventory",
  "/add",
  "/recipes",
  "/insights",
  "/household",
  "/settings",
  "/onboarding",
];
// Pages only for logged-out visitors.
const AUTH_PAGES = ["/login", "/signup"];

function matchesPrefix(pathname: string, prefixes: string[]) {
  return prefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

// Refreshes the Supabase auth session on each request and writes any updated
// auth cookies to both the request (for Server Components) and the response
// (for the browser). Also redirects based on login state. Called from src/proxy.ts.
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
  const { data } = await supabase.auth.getClaims();
  const isLoggedIn = Boolean(data?.claims?.sub);

  const { pathname } = request.nextUrl;

  if (!isLoggedIn && matchesPrefix(pathname, PROTECTED_PREFIXES)) {
    return redirectWithSession(request, "/login", supabaseResponse);
  }

  if (isLoggedIn && matchesPrefix(pathname, AUTH_PAGES)) {
    return redirectWithSession(request, "/inventory", supabaseResponse);
  }

  // Return supabaseResponse as-is. If you build a different response, copy its
  // cookies and cache headers over first, or the refreshed session is lost.
  return supabaseResponse;
}

// A redirect that keeps any refreshed auth cookies and no-cache headers.
function redirectWithSession(
  request: NextRequest,
  pathname: string,
  supabaseResponse: NextResponse,
) {
  const target = request.nextUrl.clone();
  target.pathname = pathname;
  target.search = "";

  const redirect = NextResponse.redirect(target);
  supabaseResponse.cookies.getAll().forEach((cookie) => {
    redirect.cookies.set(cookie);
  });
  for (const header of ["cache-control", "expires", "pragma"]) {
    const value = supabaseResponse.headers.get(header);
    if (value) redirect.headers.set(header, value);
  }
  return redirect;
}
