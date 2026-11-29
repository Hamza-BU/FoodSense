// TEMPORARY: Supabase connectivity check. Remove once real Supabase features exist.
import { getSupabaseEnv } from "@/lib/supabase/env";

export async function GET() {
  try {
    const { url, publishableKey } = getSupabaseEnv();

    const res = await fetch(`${url}/auth/v1/health`, {
      headers: { apikey: publishableKey },
      cache: "no-store",
    });

    if (!res.ok) {
      const body = await res.text();
      return Response.json(
        { supabase: "error", detail: `HTTP ${res.status}: ${body.slice(0, 500)}` },
        { status: 502 },
      );
    }

    return Response.json({ supabase: "ok" });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return Response.json({ supabase: "error", detail }, { status: 500 });
  }
}
