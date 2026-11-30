// URL helpers for auth redirects. Pure (no Next.js or Supabase imports), so
// they're unit-tested directly.

export const DEFAULT_AFTER_LOGIN = "/inventory";

/**
 * Makes a `next` redirect target safe: only a relative path on this site.
 * Anything else falls back to `fallback`. This is the open-redirect guard for
 * the OAuth callback; never redirect to a `next` value without it.
 *
 * Rejected: missing values, absolute URLs ("https://evil.com"),
 * protocol-relative URLs ("//evil.com"), backslash tricks ("/\evil.com",
 * which browsers treat like "//evil.com"), and control characters (a tab or
 * newline in "/\t/evil.com" is stripped by URL parsers, leaving "//evil.com").
 */
export function safeNextPath(
  raw: string | null | undefined,
  fallback: string = DEFAULT_AFTER_LOGIN,
): string {
  if (!raw || raw.length > 2048) return fallback;
  if (!raw.startsWith("/") || raw.startsWith("//")) return fallback;
  if (/[\\\u0000-\u001f\u007f]/.test(raw)) return fallback;

  // Belt and braces: resolve it against a dummy origin and make sure it
  // stays there.
  const base = "http://same-origin.invalid";
  let url: URL;
  try {
    url = new URL(raw, base);
  } catch {
    return fallback;
  }
  if (url.origin !== base) return fallback;
  return `${url.pathname}${url.search}${url.hash}`;
}

function isLocalHost(host: string): boolean {
  const name = host.replace(/:\d+$/, "");
  return name === "localhost" || name === "127.0.0.1" || name === "[::1]";
}

/**
 * This site's origin ("https://foodsense.app", "http://localhost:3000"), for
 * building OAuth redirect URLs. Never hard-coded:
 * 1. NEXT_PUBLIC_SITE_URL if set (recommended in production);
 * 2. otherwise the request's host: X-Forwarded-Host / X-Forwarded-Proto
 *    (set by Vercel's proxy), else the Host header. Plain http only for
 *    localhost.
 * Supabase only redirects to URLs on its allow list, so a spoofed Host header
 * can't send anyone elsewhere.
 */
export function originFrom({
  siteUrl,
  forwardedHost,
  forwardedProto,
  host,
}: {
  siteUrl?: string | null;
  forwardedHost?: string | null;
  forwardedProto?: string | null;
  host?: string | null;
}): string | null {
  if (siteUrl) {
    try {
      return new URL(siteUrl.startsWith("http") ? siteUrl : `https://${siteUrl}`).origin;
    } catch {
      return null;
    }
  }

  // Proxies may send comma-separated lists; the first entry is the client's.
  const h = (forwardedHost?.split(",")[0] ?? host ?? "").trim();
  if (!h || /[\s/\\@]/.test(h)) return null;
  const forwarded = forwardedProto?.split(",")[0]?.trim().toLowerCase();
  const proto =
    forwarded === "https" || forwarded === "http"
      ? forwarded
      : isLocalHost(h)
        ? "http"
        : "https";
  return `${proto}://${h}`;
}

/** Error codes the login page understands, as `/login?error=<code>`. */
export const LOGIN_ERRORS = {
  oauth: "Google sign-in didn't work. Please try again.",
} as const;

export type LoginErrorCode = keyof typeof LOGIN_ERRORS;

/** The friendly message for `?error=…`, or null for anything unknown (never echo raw input). */
export function loginErrorMessage(code: string | null | undefined): string | null {
  return code && Object.hasOwn(LOGIN_ERRORS, code) ? LOGIN_ERRORS[code as LoginErrorCode] : null;
}
