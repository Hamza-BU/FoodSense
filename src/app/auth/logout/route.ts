import { NextResponse, type NextRequest } from "next/server";

import { createClient } from "@/lib/supabase/server";

// POST /auth/logout: signs the user out and redirects to /login.
// Called by a plain HTML form (see src/components/log-out-button.tsx), so it
// works as a full-page submit even if client-side JavaScript is stuck.
export async function POST(request: NextRequest) {
  // Only accept same-origin form posts (basic CSRF protection; Server Actions
  // do this automatically, Route Handlers don't).
  const origin = request.headers.get("origin");
  if (origin && origin !== request.nextUrl.origin) {
    return new NextResponse("Forbidden", { status: 403 });
  }

  const supabase = await createClient();
  await supabase.auth.signOut();

  // 303 so the browser follows with a GET.
  return NextResponse.redirect(new URL("/login", request.url), { status: 303 });
}
