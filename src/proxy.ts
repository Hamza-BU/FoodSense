import type { NextRequest } from "next/server";

import { updateSession } from "@/lib/supabase/proxy";

// Next.js 16 request interceptor (formerly middleware.ts).
// Keeps the Supabase auth session fresh on every page request.
export async function proxy(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  matcher: [
    /*
     * Match all request paths except:
     * - _next/static (static files)
     * - _next/image (image optimization)
     * - favicon.ico and other metadata files
     * - image files (svg, png, jpg, jpeg, gif, webp, ico, avif)
     * - api/inngest: called by Inngest (signed requests, no user session), so
     *   it must never be redirected or have auth cookies refreshed
     * - sw.js and manifest.webmanifest: public PWA files, no session needed
     */
    "/((?!api/inngest|_next/static|_next/image|favicon.ico|sw\\.js|manifest\\.webmanifest|sitemap.xml|robots.txt|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|avif)$).*)",
  ],
};
