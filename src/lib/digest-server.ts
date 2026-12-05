import "server-only";

import { and, asc, desc, eq, gte, inArray, isNull, lte, or, type SQL } from "drizzle-orm";
import { authUsers } from "drizzle-orm/supabase";

import { db } from "@/db";
import {
  householdMembers,
  households,
  inventoryItems,
  notificationDigests,
  profiles,
  type NotificationDigest,
} from "@/db/schema";
import {
  buildDigestPayload,
  digestItemCount,
  localHour,
  localTodayAndTomorrow,
} from "@/lib/digest";
import {
  buildDigestEmail,
  buildUnsubscribeUrl,
  decideChannels,
  listUnsubscribeHeaders,
} from "@/lib/email";
import { getEmailConfig, getSiteUrl, sendEmail } from "@/lib/email-server";
import type { CalendarDate } from "@/lib/expiry";
import { buildDigestPushPayload } from "@/lib/push";
import { countPushSubscriptions, getVapidDetails, sendPushToUser } from "@/lib/push-server";
import { signUnsubscribeToken } from "@/lib/unsubscribe-token";

// Database side of the daily expiry digest. Used by the Inngest job
// (src/inngest/functions/expiry-check.ts) and the /inventory banner.

export type DueUser = { id: string; timeZone: string };

/**
 * Users whose local time at `at` is their notify hour. Works out the local hour
 * once per distinct timezone, then fetches the users whose (notify_hour,
 * timezone) match. Unknown timezones never match.
 */
export async function findDueUsers(at: Date): Promise<DueUser[]> {
  const zones = await db.selectDistinct({ timeZone: profiles.timezone }).from(profiles);

  const zonesByHour = new Map<number, string[]>();
  for (const { timeZone } of zones) {
    const hour = localHour(at, timeZone);
    if (hour === null) continue;
    zonesByHour.set(hour, [...(zonesByHour.get(hour) ?? []), timeZone]);
  }
  if (zonesByHour.size === 0) return [];

  const conditions: SQL[] = [];
  for (const [hour, timeZones] of zonesByHour) {
    const condition = and(eq(profiles.notifyHour, hour), inArray(profiles.timezone, timeZones));
    if (condition) conditions.push(condition);
  }

  return db
    .select({ id: profiles.id, timeZone: profiles.timezone })
    .from(profiles)
    .where(or(...conditions))
    .orderBy(asc(profiles.id));
}

/** Today's digest row for a user, if one exists. */
async function findDigest(userId: string, localDate: CalendarDate): Promise<NotificationDigest | null> {
  const [digest] = await db
    .select()
    .from(notificationDigests)
    .where(and(eq(notificationDigests.userId, userId), eq(notificationDigests.localDate, localDate)))
    .limit(1);
  return digest ?? null;
}

/**
 * Today's digest for one user: active items in ALL of their households
 * expiring today or tomorrow (their local dates; already-expired items are
 * left out).
 *
 * If today's row already exists (an earlier attempt, a retry, an overlapping
 * run), it's returned as is with created: false, so the caller can deliver any
 * channel that hasn't been sent yet (deliverDigest only sends channels whose
 * sent_*_at is null, and claims each one first). Otherwise the row is inserted
 * with ON CONFLICT DO NOTHING on (user_id, local_date). Null when nothing
 * expires soon and there's no row for today.
 */
export async function createDailyDigest(
  user: DueUser,
  at: Date,
): Promise<{ digest: NotificationDigest; created: boolean } | null> {
  const { today, tomorrow } = localTodayAndTomorrow(at, user.timeZone);

  const existing = await findDigest(user.id, today);
  if (existing) return { digest: existing, created: false };

  const rows = await db
    .select({
      householdId: households.id,
      householdName: households.name,
      name: inventoryItems.name,
      location: inventoryItems.location,
      expiryDate: inventoryItems.expiryDate,
    })
    .from(inventoryItems)
    // Membership is checked in the query: only households this user belongs to.
    .innerJoin(
      householdMembers,
      and(
        eq(householdMembers.householdId, inventoryItems.householdId),
        eq(householdMembers.userId, user.id),
      ),
    )
    .innerJoin(households, eq(households.id, inventoryItems.householdId))
    .where(
      and(
        eq(inventoryItems.status, "active"),
        gte(inventoryItems.expiryDate, today),
        lte(inventoryItems.expiryDate, tomorrow),
      ),
    );

  if (rows.length === 0) return null;

  const payload = buildDigestPayload(rows);
  const [digest] = await db
    .insert(notificationDigests)
    .values({
      userId: user.id,
      localDate: today,
      itemCount: digestItemCount(payload),
      payload,
    })
    .onConflictDoNothing({
      target: [notificationDigests.userId, notificationDigests.localDate],
    })
    .returning();
  if (digest) return { digest, created: true };

  // Another run inserted it between our check and our insert.
  const raced = await findDigest(user.id, today);
  return raced ? { digest: raced, created: false } : null;
}

type SentColumn = "sentPushAt" | "sentEmailAt";

/**
 * Claims a channel of a digest: sets its sent_*_at only if it's still null.
 * True = this caller won and must send; false = someone else already
 * sent (or is sending) it. This is what keeps each channel to at most one
 * send per digest, even with retries and overlapping runs.
 */
async function claimChannel(digestId: string, column: SentColumn): Promise<boolean> {
  const claimed = await db
    .update(notificationDigests)
    .set({ [column]: new Date() })
    .where(and(eq(notificationDigests.id, digestId), isNull(notificationDigests[column])))
    .returning({ id: notificationDigests.id });
  return claimed.length > 0;
}

/** Gives a claim back after a failed send, so a retry can try again. */
async function releaseChannel(digestId: string, column: SentColumn): Promise<void> {
  await db.update(notificationDigests).set({ [column]: null }).where(eq(notificationDigests.id, digestId));
}

/**
 * The user's email address from Supabase's auth.users, if confirmed. Read
 * through Drizzle (one SQL join on the job's own connection, no extra API
 * call or secret key). Job-only: request code takes the address from the
 * user's verified session instead.
 */
async function confirmedEmail(userId: string): Promise<string | null> {
  const [row] = await db
    .select({ email: authUsers.email, confirmedAt: authUsers.emailConfirmedAt })
    .from(authUsers)
    .where(eq(authUsers.id, userId))
    .limit(1);
  return row?.email && row.confirmedAt ? row.email : null;
}

/**
 * Sends a digest on each channel that hasn't had it yet: push and email,
 * independently (one failing or being off never stops the other). Called by
 * the job for TODAY's digest only (createDailyDigest), whether this run
 * created it or it already existed, so a retry can finish a channel that
 * failed the first time.
 *
 * Each channel is claimed first (claimChannel: sent_*_at set only if null),
 * then sent; a failed send releases the claim. So each channel goes out at
 * most once per digest, i.e. once per user per day. (A crash between claim
 * and send loses that channel for the day rather than risking a duplicate.)
 *
 * - Push: skipped if notify_push is off, no devices, or VAPID keys missing;
 *   otherwise sent to ALL the user's devices. Kept only if at least one
 *   device accepted it.
 * - Email: skipped if notify_email is off, no confirmed address, or email
 *   isn't configured (Resend key, sender, unsubscribe secret, site URL).
 *   Resend's idempotency key `digest-<id>` stops a repeat of the same send.
 *
 * Throws if a channel failed (after the other finished), so the Inngest step
 * retries.
 */
export async function deliverDigest(digest: NotificationDigest): Promise<void> {
  const [profile] = await db
    .select({
      notifyPush: profiles.notifyPush,
      notifyEmail: profiles.notifyEmail,
      displayName: profiles.displayName,
    })
    .from(profiles)
    .where(eq(profiles.id, digest.userId))
    .limit(1);
  if (!profile) return;

  const emailConfig = getEmailConfig();
  const siteUrl = getSiteUrl();
  const [subscriptionCount, email] = await Promise.all([
    profile.notifyPush && digest.sentPushAt === null ? countPushSubscriptions(digest.userId) : 0,
    profile.notifyEmail && digest.sentEmailAt === null ? confirmedEmail(digest.userId) : null,
  ]);

  const decision = decideChannels({
    notifyPush: profile.notifyPush,
    notifyEmail: profile.notifyEmail,
    subscriptionCount,
    hasEmail: email !== null,
    sentPushAt: digest.sentPushAt,
    sentEmailAt: digest.sentEmailAt,
    pushConfigured: getVapidDetails() !== null,
    emailConfigured: emailConfig !== null && siteUrl !== null,
  });

  const tag = `[FoodSense] expiry digest`;
  const who = `user ${digest.userId} (${digest.localDate})`;
  if (!decision.push.send && decision.push.reason === "not-configured") {
    console.warn(`${tag} push skipped: VAPID keys aren't set`);
  }
  if (!decision.email.send && decision.email.reason === "not-configured") {
    console.warn(
      `${tag} email skipped: ${siteUrl ? "Resend isn't set up" : "NEXT_PUBLIC_SITE_URL isn't set (jobs need it for links)"}`,
    );
  }

  const results = await Promise.allSettled([
    decision.push.send ? deliverPush(digest, who) : Promise.resolve(),
    decision.email.send && email && emailConfig && siteUrl
      ? deliverEmail(digest, who, {
          to: email,
          displayName: profile.displayName,
          siteUrl,
          unsubscribeSecret: emailConfig.unsubscribeSecret,
        })
      : Promise.resolve(),
  ]);

  const failed = results.filter((r) => r.status === "rejected");
  if (failed.length > 0) {
    throw new Error(`${tag}: ${failed.length} channel(s) failed for ${who}`, {
      cause: failed.map((f) => (f as PromiseRejectedResult).reason),
    });
  }
}

async function deliverPush(digest: NotificationDigest, who: string): Promise<void> {
  if (!(await claimChannel(digest.id, "sentPushAt"))) return;
  const payload = buildDigestPushPayload(digest);
  let result: Awaited<ReturnType<typeof sendPushToUser>>;
  try {
    result = await sendPushToUser(digest.userId, payload);
  } catch (error) {
    await releaseChannel(digest.id, "sentPushAt");
    throw error;
  }
  // No device accepted it: not sent (a retry may try again).
  if (result.sent === 0) await releaseChannel(digest.id, "sentPushAt");
  console.log(
    `[FoodSense] expiry digest push for ${who}: ` +
      `"${payload.body}" → sent ${result.sent}, removed ${result.removed}, failed ${result.failed}`,
  );
}

async function deliverEmail(
  digest: NotificationDigest,
  who: string,
  {
    to,
    displayName,
    siteUrl,
    unsubscribeSecret,
  }: { to: string; displayName: string | null; siteUrl: string; unsubscribeSecret: string },
): Promise<void> {
  if (!(await claimChannel(digest.id, "sentEmailAt"))) return;
  const unsubscribeUrl = buildUnsubscribeUrl(
    siteUrl,
    digest.userId,
    signUnsubscribeToken(digest.userId, unsubscribeSecret),
  );
  const message = buildDigestEmail(digest.payload, {
    siteUrl,
    unsubscribeUrl,
    displayName,
    today: digest.localDate,
  });
  try {
    const result = await sendEmail({
      to,
      ...message,
      headers: listUnsubscribeHeaders(unsubscribeUrl),
      idempotencyKey: `digest-${digest.id}`,
    });
    if (result.status === "skipped") {
      await releaseChannel(digest.id, "sentEmailAt");
      return;
    }
    console.log(`[FoodSense] expiry digest email for ${who}: "${message.subject}" → sent`);
  } catch (error) {
    await releaseChannel(digest.id, "sentEmailAt");
    console.error(`[FoodSense] expiry digest email for ${who}: failed`, error);
    throw error;
  }
}

export type LatestDigest = {
  id: string;
  localDate: CalendarDate;
  itemCount: number;
};

/**
 * The user's most recent digest, if any. The caller compares its localDate
 * with the device's today (the /inventory banner only shows today's).
 */
export async function getLatestDigest(userId: string): Promise<LatestDigest | null> {
  const [digest] = await db
    .select({
      id: notificationDigests.id,
      localDate: notificationDigests.localDate,
      itemCount: notificationDigests.itemCount,
    })
    .from(notificationDigests)
    .where(eq(notificationDigests.userId, userId))
    .orderBy(desc(notificationDigests.localDate))
    .limit(1);
  return digest ?? null;
}
