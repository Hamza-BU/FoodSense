import { NextResponse, type NextRequest } from "next/server";

import { createClient } from "@/lib/supabase/server";
import { originFrom, safeNextPath } from "@/lib/urls";

// GET /auth/callback?code=…&next=…
// Where Supabase sends the browser after "Continue with Google" (see
// signInWithGoogle in src/app/(auth)/actions.ts). Exchanges the one-time code
// for a session (the PKCE code verifier is in a cookie set when the flow
// started), which sets the auth cookies, then redirects to `next`.
//
// SECURITY: `next` comes from the URL, so it goes through safeNextPath():
// only relative paths on this site ("/inventory"), never "//host" or a full
// URL. Anything else becomes /inventory. Users without a household are then
// sent to /onboarding by the (app) layout, as usual.
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const next = safeNextPath(searchParams.get("next"));
  const code = searchParams.get("code");

  const origin =
    originFrom({
      siteUrl: process.env.NEXT_PUBLIC_SITE_URL,
      forwardedHost: request.headers.get("x-forwarded-host"),
      forwardedProto: request.headers.get("x-forwarded-proto"),
      host: request.headers.get("host"),
    }) ?? request.nextUrl.origin;

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      return NextResponse.redirect(`${origin}${next}`);
    }
    console.error("OAuth code exchange failed:", error.code, error.message);
  } else {
    // e.g. the user cancelled on Google's screen: ?error=access_denied&error_description=…
    console.error(
      "OAuth callback without a code:",
      searchParams.get("error"),
      searchParams.get("error_description"),
    );
  }

  // A fixed error code; the login page maps it to a friendly message.
  return NextResponse.redirect(`${origin}/login?error=oauth`);
}
