import { eq } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/db";
import { profiles } from "@/db/schema";
import { escapeHtml, UNSUBSCRIBE_PATH } from "@/lib/email";
import { getUnsubscribeSecret } from "@/lib/email-server";
import { verifyUnsubscribeToken } from "@/lib/unsubscribe-token";

// /email/unsubscribe?u=<user id>&t=<token>: the link in every daily email.
// Works logged out (the proxy doesn't protect /email); the signed token is
// the proof, checked with verifyUnsubscribeToken (constant-time).
//
// - GET only shows a "Turn off daily emails" button: mail scanners open links
//   to check them, and that must never unsubscribe anyone.
// - POST turns notify_email off for that user. It accepts both our button's
//   form and RFC 8058 one-click (mail apps POST "List-Unsubscribe=One-Click"
//   to the List-Unsubscribe URL, so u and t come from the query string).
// Problems show a friendly page, never error text.

const paramsSchema = z.object({
  u: z.uuid(),
  t: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});

type Params = z.infer<typeof paramsSchema>;

function readParams(source: { get(name: string): unknown }): Params | null {
  const parsed = paramsSchema.safeParse({ u: source.get("u"), t: source.get("t") });
  return parsed.success ? parsed.data : null;
}

function isValid(params: Params | null): params is Params {
  const secret = getUnsubscribeSecret();
  return params !== null && secret !== null && verifyUnsubscribeToken(params.u, params.t, secret);
}

export async function GET(request: Request) {
  const params = readParams(new URL(request.url).searchParams);
  if (!isValid(params)) return invalidPage();

  const action = `${UNSUBSCRIBE_PATH}?${new URLSearchParams({ u: params.u, t: params.t })}`;
  return page(
    "Turn off daily emails?",
    `<p>You'll stop getting the daily FoodSense email about food that's about to expire.</p>
<form method="post" action="${escapeHtml(action)}">
<button type="submit">Turn off daily emails</button>
</form>
<p class="small">Changed your mind? Just close this page.</p>`,
  );
}

export async function POST(request: Request) {
  // One-click sends u and t in the URL; our form sends them there too. Form
  // fields are accepted as well, for any client that posts them in the body.
  let params = readParams(new URL(request.url).searchParams);
  if (!params) {
    try {
      params = readParams(await request.formData());
    } catch {
      params = null;
    }
  }
  if (!isValid(params)) return invalidPage();

  await db.update(profiles).set({ notifyEmail: false }).where(eq(profiles.id, params.u));

  return page(
    "You're unsubscribed",
    `<p>You won't get daily emails any more.</p>
<p>Want them back? Turn on <strong>Daily email</strong> in <a href="/settings">FoodSense settings</a>.</p>`,
  );
}

function invalidPage() {
  return page(
    "This link isn't valid",
    `<p>This unsubscribe link isn't valid. It may be incomplete: try opening it again from the email.</p>
<p>You can also turn off daily emails in <a href="/settings">FoodSense settings</a>.</p>`,
    400,
  );
}

/** A small standalone page (route handlers don't use the app layout). */
function page(title: string, body: string, status = 200) {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)} · FoodSense</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; background: #f5f5f5; color: #1a1a1a; }
  main { max-width: 28rem; margin: 0 auto; padding: max(3rem, env(safe-area-inset-top)) 1.25rem max(2rem, env(safe-area-inset-bottom)); }
  .card { background: #fff; border-radius: 0.875rem; padding: 1.5rem; }
  .brand { color: #1f8a4c; font-weight: 700; font-size: 1.25rem; margin: 0 0 1rem; }
  h1 { font-size: 1.375rem; margin: 0 0 0.75rem; }
  p { line-height: 1.5; margin: 0 0 1rem; }
  .small { font-size: 0.875rem; color: #6b6b6b; margin: 1rem 0 0; }
  a { color: #1f8a4c; }
  button { width: 100%; min-height: 3rem; border: 0; border-radius: 0.625rem; background: #1f8a4c; color: #fff; font: inherit; font-weight: 600; cursor: pointer; }
  button:focus-visible { outline: 3px solid #1f8a4c55; outline-offset: 2px; }
  @media (prefers-color-scheme: dark) {
    body { background: #141414; color: #f5f5f5; }
    .card { background: #1f1f1f; }
    .brand, a { color: #34b36a; }
    .small { color: #a3a3a3; }
  }
</style>
</head>
<body>
<main>
<div class="card">
<p class="brand">FoodSense</p>
<h1>${escapeHtml(title)}</h1>
${body}
</div>
</main>
</body>
</html>`;
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
      // The token is in the URL: don't leak it to linked sites.
      "Referrer-Policy": "no-referrer",
    },
  });
}
