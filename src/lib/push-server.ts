import "server-only";

import { eq, inArray } from "drizzle-orm";
import { sendNotification, WebPushError, type PushSubscription } from "web-push";

import { db } from "@/db";
import { pushSubscriptions } from "@/db/schema";
import { isGoneSubscriptionStatus, type PushPayload } from "@/lib/push";

// Sends Web Push messages to a user's devices (every row in
// push_subscriptions for them). Used by deliverDigest() and the test button.

/** How long a push service keeps trying an offline device: a daily alert is stale after 12 h. */
const PUSH_TTL_SECONDS = 12 * 60 * 60;
const PUSH_TIMEOUT_MS = 10_000;

type VapidDetails = { subject: string; publicKey: string; privateKey: string };

/** The VAPID keys from the environment, or null if any is missing. */
export function getVapidDetails(): VapidDetails | null {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT;
  if (!publicKey || !privateKey || !subject) return null;
  return { subject, publicKey, privateKey };
}

export async function countPushSubscriptions(userId: string): Promise<number> {
  return db.$count(pushSubscriptions, eq(pushSubscriptions.userId, userId));
}

export type PushSendResult = {
  /** Devices the push service accepted the message for. */
  sent: number;
  /** Subscriptions deleted because the push service said they're gone (404/410). */
  removed: number;
  /** Other errors (logged; the subscription is kept). */
  failed: number;
};

/**
 * Sends `payload` to every device the user subscribed. Never throws for a
 * single device's error: 404/410 deletes that subscription, anything else is
 * logged. Updates last_used_at on the subscriptions that worked.
 */
export async function sendPushToUser(userId: string, payload: PushPayload): Promise<PushSendResult> {
  const vapidDetails = getVapidDetails();
  if (!vapidDetails) throw new Error("Push isn't configured (VAPID keys missing).");

  const subscriptions = await db
    .select({
      id: pushSubscriptions.id,
      endpoint: pushSubscriptions.endpoint,
      p256dh: pushSubscriptions.p256dh,
      auth: pushSubscriptions.auth,
    })
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.userId, userId));

  const body = JSON.stringify(payload);
  const outcomes = await Promise.all(
    subscriptions.map(async (sub): Promise<"sent" | "gone" | "failed"> => {
      const target: PushSubscription = {
        endpoint: sub.endpoint,
        keys: { p256dh: sub.p256dh, auth: sub.auth },
      };
      try {
        await sendNotification(target, body, {
          vapidDetails,
          TTL: PUSH_TTL_SECONDS,
          urgency: "normal",
          timeout: PUSH_TIMEOUT_MS,
        });
        return "sent";
      } catch (error) {
        const status = error instanceof WebPushError ? error.statusCode : undefined;
        if (isGoneSubscriptionStatus(status)) return "gone";
        // Don't log the endpoint: it's a per-device secret-ish URL.
        console.error(
          `[FoodSense] push to a device of user ${userId} failed (status ${status ?? "n/a"})`,
          error instanceof Error ? error.message : error,
        );
        return "failed";
      }
    }),
  );

  const idsWith = (outcome: string) =>
    subscriptions.filter((_, i) => outcomes[i] === outcome).map((s) => s.id);
  const sentIds = idsWith("sent");
  const goneIds = idsWith("gone");

  await Promise.all([
    goneIds.length > 0
      ? db.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, goneIds))
      : null,
    sentIds.length > 0
      ? db
          .update(pushSubscriptions)
          .set({ lastUsedAt: new Date() })
          .where(inArray(pushSubscriptions.id, sentIds))
      : null,
  ]);

  return { sent: sentIds.length, removed: goneIds.length, failed: idsWith("failed").length };
}
