"use server";

import { and, eq, ne } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/db";
import { profiles } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { isValidTimeZone } from "@/lib/digest";

const timeZoneSchema = z
  .string()
  .trim()
  .max(64)
  .refine(isValidTimeZone, { error: "Unknown timezone." });

/**
 * Saves the browser's timezone (Intl...resolvedOptions().timeZone) to the
 * user's profile. Called by TimezoneSync only when it differs from the saved
 * one; the WHERE also skips the write when nothing changed.
 */
export async function saveTimezone(timeZone: string): Promise<{ ok: boolean }> {
  const user = await requireUser();
  const parsed = timeZoneSchema.safeParse(timeZone);
  if (!parsed.success) return { ok: false };

  await db
    .update(profiles)
    .set({ timezone: parsed.data })
    .where(and(eq(profiles.id, user.id), ne(profiles.timezone, parsed.data)));
  return { ok: true };
}
