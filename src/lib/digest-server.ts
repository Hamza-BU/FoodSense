import "server-only";

import { and, asc, desc, eq, gte, inArray, lte, or, type SQL } from "drizzle-orm";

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
  buildDigestMessage,
  buildDigestPayload,
  digestItemCount,
  localHour,
  localTodayAndTomorrow,
} from "@/lib/digest";
import type { CalendarDate } from "@/lib/expiry";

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

/**
 * Builds and stores today's digest for one user: active items in ALL of their
 * households expiring today or tomorrow (their local dates; already-expired
 * items are left out).
 *
 * Returns the new digest only if this call created it. Returns null when
 * nothing expires soon, or when a digest for that date already exists (ON
 * CONFLICT DO NOTHING on (user_id, local_date)), so the caller delivers at
 * most once per user per day.
 */
export async function createDailyDigest(
  user: DueUser,
  at: Date,
): Promise<NotificationDigest | null> {
  const { today, tomorrow } = localTodayAndTomorrow(at, user.timeZone);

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

  return digest ?? null;
}

/**
 * Sends a digest to the user. For now it only logs what it WOULD send; push
 * (sent_push_at) and email (sent_email_at) come later and must use
 * buildDigestMessage() so every channel says the same thing.
 */
export async function deliverDigest(digest: NotificationDigest): Promise<void> {
  const message = buildDigestMessage(digest.payload);
  console.log(
    `[FoodSense] expiry digest for user ${digest.userId} (${digest.localDate}): ${message}`,
  );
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
