import "server-only";

import { eq } from "drizzle-orm";

import { db } from "@/db";
import { profiles } from "@/db/schema";
import { isValidTimeZone } from "@/lib/digest";
import { today, type CalendarDate } from "@/lib/expiry";

// The user's own time, for server-rendered pages (the server runs in UTC).
// profiles.timezone is kept in step with the device by TimezoneSync; an
// unknown or missing value falls back to UTC.

/** The user's saved IANA timezone, or "UTC" if it's missing or unknown. */
export async function userTimeZone(userId: string): Promise<string> {
  const [profile] = await db
    .select({ timezone: profiles.timezone })
    .from(profiles)
    .where(eq(profiles.id, userId))
    .limit(1);
  const zone = profile?.timezone;
  return zone && isValidTimeZone(zone) ? zone : "UTC";
}

/** The user's "today" in their saved timezone. */
export async function userToday(userId: string): Promise<CalendarDate> {
  return today(await userTimeZone(userId));
}
