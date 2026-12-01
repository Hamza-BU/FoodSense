"use server";

import { and, eq, sql } from "drizzle-orm";
import { headers } from "next/headers";
import { z } from "zod";

import { db } from "@/db";
import { profiles, pushSubscriptions } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { buildTestPushPayload } from "@/lib/push";
import { getVapidDetails, sendPushToUser } from "@/lib/push-server";

// Notification settings actions (/settings). Each one gets the user from the
// verified session (requireUser) and validates input with zod. Subscriptions
// are only ever read or changed for that user.

export type PushActionResult = { ok: true; message?: string } | { ok: false; error: string };

// PushSubscription.toJSON(): { endpoint, expirationTime, keys: { p256dh, auth } }.
const subscriptionSchema = z.object({
  endpoint: z
    .url({ protocol: /^https$/ })
    .max(2048),
  keys: z.object({
    p256dh: z.string().min(1).max(256),
    auth: z.string().min(1).max(256),
  }),
});

const endpointSchema = z.url({ protocol: /^https$/ }).max(2048);

/**
 * Saves this browser's push subscription for the current user and turns
 * notify_push on. Upserts by endpoint: if the same browser was subscribed by
 * another account, the row moves to this user (one browser = one owner).
 */
export async function subscribePush(subscription: unknown): Promise<PushActionResult> {
  const user = await requireUser();
  const parsed = subscriptionSchema.safeParse(subscription);
  if (!parsed.success) return { ok: false, error: "That subscription isn't valid." };
  const { endpoint, keys } = parsed.data;

  const userAgent = (await headers()).get("user-agent")?.slice(0, 500) ?? null;

  await db.transaction(async (tx) => {
    await tx
      .insert(pushSubscriptions)
      .values({ userId: user.id, endpoint, p256dh: keys.p256dh, auth: keys.auth, userAgent })
      .onConflictDoUpdate({
        target: pushSubscriptions.endpoint,
        set: {
          userId: user.id,
          p256dh: keys.p256dh,
          auth: keys.auth,
          userAgent,
          // A moved or renewed subscription counts as new.
          createdAt: sql`now()`,
        },
      });
    await tx.update(profiles).set({ notifyPush: true }).where(eq(profiles.id, user.id));
  });
  return { ok: true };
}

/**
 * Turns daily push alerts off: deletes this browser's subscription (only if
 * it belongs to the current user) and sets notify_push = false. `endpoint` is
 * null when the browser had no subscription left.
 */
export async function unsubscribePush(endpoint: string | null): Promise<PushActionResult> {
  const user = await requireUser();
  const parsed = endpointSchema.nullable().safeParse(endpoint);
  if (!parsed.success) return { ok: false, error: "That subscription isn't valid." };

  await db.transaction(async (tx) => {
    if (parsed.data) {
      await tx
        .delete(pushSubscriptions)
        .where(
          and(eq(pushSubscriptions.endpoint, parsed.data), eq(pushSubscriptions.userId, user.id)),
        );
    }
    await tx.update(profiles).set({ notifyPush: false }).where(eq(profiles.id, user.id));
  });
  return { ok: true };
}

const notifyHourSchema = z.number().int().min(0).max(23);

/** "Alert time": the local hour the daily digest is sent (profiles.notify_hour). */
export async function updateNotifyHour(hour: number): Promise<PushActionResult> {
  const user = await requireUser();
  const parsed = notifyHourSchema.safeParse(hour);
  if (!parsed.success) return { ok: false, error: "Pick a time from the list." };

  await db.update(profiles).set({ notifyHour: parsed.data }).where(eq(profiles.id, user.id));
  return { ok: true };
}

/** "Send test notification": a push to all of this user's devices, right now. */
export async function sendTestPush(): Promise<PushActionResult> {
  const user = await requireUser();
  if (!getVapidDetails()) {
    return { ok: false, error: "Push isn't set up on the server yet (VAPID keys missing)." };
  }

  const result = await sendPushToUser(user.id, buildTestPushPayload());
  if (result.sent === 0) {
    return {
      ok: false,
      error:
        result.removed > 0
          ? "This device's subscription had expired. Turn alerts off and on again."
          : "Couldn't send a test notification. Try again in a moment.",
    };
  }
  return {
    ok: true,
    message: result.sent === 1 ? "Test sent." : `Test sent to ${result.sent} devices.`,
  };
}
