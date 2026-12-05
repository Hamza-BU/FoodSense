// Daily digest email: pure helpers, no Node or database imports (safe
// anywhere, unit-tested). Sending lives in src/lib/email-server.ts; delivery
// (when to send which channel) in src/lib/digest-server.ts.

import {
  buildDigestMessage,
  type DigestItem,
  type DigestPayload,
} from "./digest";
import { addDays, formatCalendarDate, type CalendarDate } from "./expiry";
import { DIGEST_PUSH_URL, shouldSendPush } from "./push";

// ---------------------------------------------------------------------------
// Which channels a digest should still be sent on

export type PushSkipReason = "already-sent" | "push-disabled" | "no-subscriptions" | "not-configured";
export type EmailSkipReason = "already-sent" | "email-disabled" | "no-address" | "not-configured";

export type ChannelDecision<Reason extends string> = { send: true } | { send: false; reason: Reason };

export type ChannelDecisions = {
  push: ChannelDecision<PushSkipReason>;
  email: ChannelDecision<EmailSkipReason>;
};

/**
 * Whether deliverDigest() should send each channel. The channels are
 * independent: one being off, unconfigured or already sent never affects the
 * other. A channel whose sent_*_at is set is never sent again (retries and
 * re-runs only fill in what's missing).
 */
export function decideChannels({
  notifyPush,
  notifyEmail,
  subscriptionCount,
  hasEmail,
  sentPushAt,
  sentEmailAt,
  pushConfigured,
  emailConfigured,
}: {
  notifyPush: boolean;
  notifyEmail: boolean;
  subscriptionCount: number;
  /** A confirmed email address was found for the user. */
  hasEmail: boolean;
  sentPushAt: Date | string | null;
  sentEmailAt: Date | string | null;
  /** VAPID keys are set. */
  pushConfigured: boolean;
  /** Resend key, sender address, unsubscribe secret and site URL are set. */
  emailConfigured: boolean;
}): ChannelDecisions {
  let push: ChannelDecision<PushSkipReason>;
  if (sentPushAt !== null) push = { send: false, reason: "already-sent" };
  else {
    const decision = shouldSendPush({ notifyPush, subscriptionCount });
    push = !decision.send
      ? decision
      : pushConfigured
        ? { send: true }
        : { send: false, reason: "not-configured" };
  }

  let email: ChannelDecision<EmailSkipReason>;
  if (sentEmailAt !== null) email = { send: false, reason: "already-sent" };
  else if (!notifyEmail) email = { send: false, reason: "email-disabled" };
  else if (!hasEmail) email = { send: false, reason: "no-address" };
  else if (!emailConfigured) email = { send: false, reason: "not-configured" };
  else email = { send: true };

  return { push, email };
}

// ---------------------------------------------------------------------------
// HTML safety

/** Escapes text for HTML content and attribute values. Use on EVERY user-provided value. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** A subject line can't contain line breaks or control characters (header injection). */
export function cleanSubject(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
}

// ---------------------------------------------------------------------------
// Links

/** "https://foodsense.app" with no trailing slash, or null if it isn't an http(s) URL. */
export function normalizeSiteUrl(siteUrl: string | null | undefined): string | null {
  if (!siteUrl) return null;
  try {
    const url = new URL(siteUrl.startsWith("http") ? siteUrl : `https://${siteUrl}`);
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
  } catch {
    return null;
  }
}

export const UNSUBSCRIBE_PATH = "/email/unsubscribe";

/** The one-click unsubscribe link (also the List-Unsubscribe header). */
export function buildUnsubscribeUrl(siteUrl: string, userId: string, token: string): string {
  const params = new URLSearchParams({ u: userId, t: token });
  return `${siteUrl}${UNSUBSCRIBE_PATH}?${params}`;
}

/** Headers that let mail apps show their own Unsubscribe button (RFC 8058 one-click). */
export function listUnsubscribeHeaders(unsubscribeUrl: string): Record<string, string> {
  return {
    "List-Unsubscribe": `<${unsubscribeUrl}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };
}

// ---------------------------------------------------------------------------
// The email

const LOCATION_LABELS: Record<DigestItem["location"], string> = {
  fridge: "Fridge",
  freezer: "Freezer",
  pantry: "Pantry",
};

/** "Expires today", "Expires tomorrow" (or a date, for anything else). */
export function expiryLabel(expiryDate: CalendarDate, today: CalendarDate): string {
  if (expiryDate <= today) return "Expires today";
  if (expiryDate === addDays(today, 1)) return "Expires tomorrow";
  return `Expires ${formatCalendarDate(expiryDate, { weekday: "short", month: "short", day: "numeric" }, "en-US")}`;
}

export type DigestEmail = { subject: string; html: string; text: string };

// Brand green (validated for contrast with white text) and neutral inks.
const GREEN = "#1f8a4c";
const INK = "#1a1a1a";
const MUTED = "#6b6b6b";
const BORDER = "#e5e5e5";
const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

/**
 * The daily digest as an email: subject (from buildDigestMessage, like the
 * push), table-based inline-styled HTML (Gmail, Apple Mail, Outlook) and a
 * plain-text version. Every user-provided value is escaped.
 */
export function buildDigestEmail(
  payload: DigestPayload,
  {
    siteUrl,
    unsubscribeUrl,
    displayName,
    today,
    test = false,
  }: {
    siteUrl: string;
    unsubscribeUrl: string;
    displayName: string | null;
    /** The user's local date the digest is for (digest.local_date). */
    today: CalendarDate;
    /** A "Send test email" sample: marked as a test in the subject and body. */
    test?: boolean;
  },
): DigestEmail {
  const message = buildDigestMessage(payload);
  const subject = cleanSubject(`${test ? "[Test] " : ""}${message}`);
  const name = displayName?.trim() || null;
  const greeting = name ? `Hi ${name},` : "Hi,";
  const intro = "Here's the food in your kitchen that expires today or tomorrow. Use it first!";
  const testNote = "This is a test email with sample items. Your real daily email lists your own food.";
  const recipesUrl = `${siteUrl}/recipes`;
  const inventoryUrl = `${siteUrl}${DIGEST_PUSH_URL}`;
  const settingsUrl = `${siteUrl}/settings`;
  const households = payload.households.filter((h) => h.items.length > 0);
  const showHouseholds = households.length > 1;

  // --- HTML -----------------------------------------------------------------
  const e = escapeHtml;
  const itemRows = households
    .map((household) => {
      const heading = showHouseholds
        ? `<tr><td colspan="2" style="padding:16px 0 4px;font-size:13px;font-weight:600;color:${MUTED};text-transform:uppercase;letter-spacing:0.04em;">${e(household.name)}</td></tr>`
        : "";
      const rows = household.items
        .map((item) => {
          const label = expiryLabel(item.expiryDate, today);
          const urgent = label === "Expires today";
          return `<tr>
<td style="padding:10px 0;border-bottom:1px solid ${BORDER};font-size:16px;color:${INK};">${e(item.name)}<br><span style="font-size:13px;color:${MUTED};">${LOCATION_LABELS[item.location]}</span></td>
<td align="right" style="padding:10px 0 10px 12px;border-bottom:1px solid ${BORDER};font-size:14px;white-space:nowrap;color:${urgent ? "#b42318" : MUTED};font-weight:${urgent ? 600 : 400};">${label}</td>
</tr>`;
        })
        .join("\n");
      return heading + rows;
    })
    .join("\n");

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>${e(subject)}</title>
</head>
<body style="margin:0;padding:0;background:#f5f5f5;">
<div style="display:none;max-height:0;overflow:hidden;">${e(message)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f5f5f5;">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background:#ffffff;border-radius:12px;font-family:${FONT};">
<tr><td style="padding:24px 24px 0;font-size:20px;font-weight:700;color:${GREEN};">FoodSense</td></tr>
<tr><td style="padding:16px 24px 0;font-size:16px;line-height:24px;color:${INK};">
${test ? `<p style="margin:0 0 12px;padding:8px 12px;background:#fff7e6;border-radius:8px;font-size:14px;color:${INK};">${testNote}</p>` : ""}
<p style="margin:0 0 8px;">${e(greeting)}</p>
<p style="margin:0;">${intro}</p>
</td></tr>
<tr><td style="padding:8px 24px 0;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="font-family:${FONT};">
${itemRows}
</table>
</td></tr>
<tr><td align="center" style="padding:24px 24px 8px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td align="center" bgcolor="${GREEN}" style="border-radius:8px;">
<a href="${e(recipesUrl)}" style="display:inline-block;padding:14px 28px;font-family:${FONT};font-size:16px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px;">See what to cook</a>
</td></tr></table>
</td></tr>
<tr><td align="center" style="padding:4px 24px 24px;font-size:14px;">
<a href="${e(inventoryUrl)}" style="color:${GREEN};text-decoration:underline;">Open your inventory</a>
</td></tr>
<tr><td style="padding:16px 24px 24px;border-top:1px solid ${BORDER};font-size:12px;line-height:18px;color:${MUTED};">
You get this because you turned on daily emails in FoodSense settings.<br>
<a href="${e(unsubscribeUrl)}" style="color:${MUTED};text-decoration:underline;">Unsubscribe</a> &middot;
<a href="${e(settingsUrl)}" style="color:${MUTED};text-decoration:underline;">Email settings</a>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;

  // --- Plain text -----------------------------------------------------------
  const textItems = households
    .map((household) => {
      const lines = household.items.map(
        (item) =>
          `- ${item.name} (${LOCATION_LABELS[item.location]}): ${expiryLabel(item.expiryDate, today)}`,
      );
      return showHouseholds ? [`${household.name}:`, ...lines].join("\n") : lines.join("\n");
    })
    .join("\n\n");

  const text = [
    ...(test ? [testNote, ""] : []),
    greeting,
    "",
    intro,
    "",
    textItems,
    "",
    `See what to cook: ${recipesUrl}`,
    `Open your inventory: ${inventoryUrl}`,
    "",
    "--",
    "You get this because you turned on daily emails in FoodSense settings.",
    `Unsubscribe: ${unsubscribeUrl}`,
    `Email settings: ${settingsUrl}`,
  ].join("\n");

  return { subject, html, text };
}

/** Sample items for "Send test email": today and tomorrow in the user's own dates. */
export function sampleDigestPayload(today: CalendarDate): DigestPayload {
  const tomorrow = addDays(today, 1);
  return {
    households: [
      {
        id: "sample",
        name: "Your kitchen",
        items: [
          { name: "Milk", location: "fridge", expiryDate: today },
          { name: "Spinach", location: "fridge", expiryDate: tomorrow },
          { name: "Sourdough bread", location: "pantry", expiryDate: tomorrow },
        ],
      },
    ],
  };
}
