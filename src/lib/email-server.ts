import "server-only";

import { Resend } from "resend";

import { normalizeSiteUrl } from "@/lib/email";
import { isUsableSecret } from "@/lib/unsubscribe-token";

// Sending email with Resend. Server only: RESEND_API_KEY and
// EMAIL_UNSUBSCRIBE_SECRET must never reach the browser.
//
// Not configured (no key or sender) → sendEmail() logs one warning and skips;
// it never throws for that. A real send error (Resend rejected it, network)
// does throw, so the Inngest step retries.

export type EmailConfig = {
  apiKey: string;
  from: string;
  unsubscribeSecret: string;
};

/**
 * Resend key, sender and unsubscribe secret, or null if any is missing. All
 * three are needed: every digest email carries a signed unsubscribe link.
 */
export function getEmailConfig(): EmailConfig | null {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim();
  const unsubscribeSecret = process.env.EMAIL_UNSUBSCRIBE_SECRET?.trim();
  if (!apiKey || !from || !isUsableSecret(unsubscribeSecret)) return null;
  return { apiKey, from, unsubscribeSecret };
}

/** The unsubscribe secret on its own (the unsubscribe route doesn't need Resend). */
export function getUnsubscribeSecret(): string | null {
  const secret = process.env.EMAIL_UNSUBSCRIBE_SECRET?.trim();
  return isUsableSecret(secret) ? secret : null;
}

/**
 * NEXT_PUBLIC_SITE_URL as an origin, or null. Jobs have no request to take
 * the host from, so digest emails are skipped without it.
 */
export function getSiteUrl(): string | null {
  return normalizeSiteUrl(process.env.NEXT_PUBLIC_SITE_URL?.trim());
}

let client: { apiKey: string; resend: Resend } | null = null;
let warnedNotConfigured = false;

function resendFor(apiKey: string): Resend {
  if (client?.apiKey !== apiKey) client = { apiKey, resend: new Resend(apiKey) };
  return client.resend;
}

export class EmailSendError extends Error {
  constructor(readonly code: string) {
    // A code only: never the provider's message (may echo addresses or keys).
    super(`email send failed: ${code}`);
    this.name = "EmailSendError";
  }
}

export type SendEmailResult = { status: "sent"; id: string } | { status: "skipped"; reason: "not-configured" };

/**
 * Sends one email. `idempotencyKey` makes Resend drop a repeat of the same
 * send (for 24 hours), so a retried step can't deliver it twice.
 */
export async function sendEmail({
  to,
  subject,
  html,
  text,
  headers,
  idempotencyKey,
}: {
  to: string;
  subject: string;
  html: string;
  text: string;
  headers?: Record<string, string>;
  idempotencyKey?: string;
}): Promise<SendEmailResult> {
  const config = getEmailConfig();
  if (!config) {
    if (!warnedNotConfigured) {
      warnedNotConfigured = true;
      console.warn(
        "[FoodSense] email skipped: RESEND_API_KEY, EMAIL_FROM or EMAIL_UNSUBSCRIBE_SECRET isn't set",
      );
    }
    return { status: "skipped", reason: "not-configured" };
  }

  let response: Awaited<ReturnType<Resend["emails"]["send"]>>;
  try {
    response = await resendFor(config.apiKey).emails.send(
      { from: config.from, to, subject, html, text, headers },
      idempotencyKey ? { idempotencyKey } : undefined,
    );
  } catch {
    throw new EmailSendError("network");
  }
  if (response.error) throw new EmailSendError(response.error.name);
  return { status: "sent", id: response.data.id };
}
