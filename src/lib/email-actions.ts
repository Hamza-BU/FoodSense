"use server";

import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import { headers } from "next/headers";
import { z } from "zod";

import { db } from "@/db";
import { profiles } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { isValidTimeZone } from "@/lib/digest";
import {
  buildDigestEmail,
  buildUnsubscribeUrl,
  listUnsubscribeHeaders,
  sampleDigestPayload,
} from "@/lib/email";
import { getEmailConfig, getSiteUrl, sendEmail } from "@/lib/email-server";
import { today } from "@/lib/expiry";
import { signUnsubscribeToken } from "@/lib/unsubscribe-token";
import { originFrom } from "@/lib/urls";

// Email settings actions (/settings). The user always comes from the verified
// session (requireUser), and only their own profile is read or changed.

export type EmailActionResult = { ok: true; message?: string } | { ok: false; error: string };

/** Seconds between test emails, per user (profiles.last_test_email_at). */
const TEST_EMAIL_INTERVAL_SECONDS = 60;

/** "Daily email" switch: profiles.notify_email for the current user. */
export async function updateNotifyEmail(enabled: boolean): Promise<EmailActionResult> {
  const user = await requireUser();
  const parsed = z.boolean().safeParse(enabled);
  if (!parsed.success) return { ok: false, error: "That setting isn't valid." };
  if (parsed.data && !getEmailConfig()) return { ok: false, error: "Email isn't set up yet." };
  if (parsed.data && !user.email) return { ok: false, error: "Your account has no email address." };

  await db.update(profiles).set({ notifyEmail: parsed.data }).where(eq(profiles.id, user.id));
  return { ok: true };
}

/**
 * "Send test email": a sample digest to the logged-in user's OWN address
 * (from their session), at most once a minute. Doesn't create a
 * notification_digests row, so it never affects the real daily email.
 */
export async function sendTestEmail(): Promise<EmailActionResult> {
  const user = await requireUser();
  const config = getEmailConfig();
  if (!config) return { ok: false, error: "Email isn't set up yet." };
  if (!user.email) return { ok: false, error: "Your account has no email address." };

  // A test from a request can take the host from the request when
  // NEXT_PUBLIC_SITE_URL isn't set (the daily job can't).
  const h = await headers();
  const siteUrl =
    getSiteUrl() ??
    originFrom({
      forwardedHost: h.get("x-forwarded-host"),
      forwardedProto: h.get("x-forwarded-proto"),
      host: h.get("host"),
    });
  if (!siteUrl) return { ok: false, error: "Couldn't work out this site's address." };

  // Claim the once-a-minute slot atomically (two quick taps can't both pass).
  const [claimed] = await db
    .update(profiles)
    .set({ lastTestEmailAt: sql`now()` })
    .where(
      and(
        eq(profiles.id, user.id),
        or(
          isNull(profiles.lastTestEmailAt),
          lt(profiles.lastTestEmailAt, sql`now() - make_interval(secs => ${TEST_EMAIL_INTERVAL_SECONDS})`),
        ),
      ),
    )
    .returning({ displayName: profiles.displayName, timezone: profiles.timezone });
  if (!claimed) return { ok: false, error: "You just sent one. Try again in a minute." };

  const day = today(isValidTimeZone(claimed.timezone) ? claimed.timezone : "UTC");
  const unsubscribeUrl = buildUnsubscribeUrl(
    siteUrl,
    user.id,
    signUnsubscribeToken(user.id, config.unsubscribeSecret),
  );
  const message = buildDigestEmail(sampleDigestPayload(day), {
    siteUrl,
    unsubscribeUrl,
    displayName: claimed.displayName,
    today: day,
    test: true,
  });

  try {
    const result = await sendEmail({
      to: user.email,
      ...message,
      headers: listUnsubscribeHeaders(unsubscribeUrl),
    });
    if (result.status === "skipped") return { ok: false, error: "Email isn't set up yet." };
  } catch (error) {
    console.error("[FoodSense] test email failed", error);
    return { ok: false, error: "Couldn't send the test email. Try again in a minute." };
  }
  return { ok: true, message: `Test email sent to ${user.email}.` };
}
