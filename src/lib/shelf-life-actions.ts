"use server";

import { and, eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { db } from "@/db";
import { householdShelfLife, households, storageLocation } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { requireActiveHousehold } from "@/lib/household";

// Household settings → "Learned shelf life". Any member of the ACTIVE
// household (verified by requireActiveHousehold(); the household id never
// comes from the client) can reset what it learned or turn learning off.
//
// A reset doesn't just delete the row: the next recompute would learn the
// same thing again from the same history. It sets the row back to the base
// rule and records reset_at, so only items finished after the reset count.

export type ShelfLifeActionResult = { ok: true; message: string } | { ok: false; error: string };

function revalidate() {
  revalidatePath("/household");
  revalidatePath("/inventory");
  revalidatePath("/add", "layout");
}

const resetSchema = z.object({
  categorySlug: z.string().min(1).max(100),
  location: z.enum(storageLocation.enumValues),
});

export async function resetLearnedShelfLife(raw: unknown): Promise<ShelfLifeActionResult> {
  await requireUser();
  const parsed = resetSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Invalid input." };
  const household = await requireActiveHousehold();

  await db
    .update(householdShelfLife)
    .set({
      days: sql`${householdShelfLife.baseDays}`,
      sampleCount: 0,
      resetAt: new Date(),
    })
    .where(
      and(
        eq(householdShelfLife.householdId, household.id),
        eq(householdShelfLife.categorySlug, parsed.data.categorySlug),
        eq(householdShelfLife.location, parsed.data.location),
      ),
    );
  revalidate();
  return { ok: true, message: "Back to the standard shelf life" };
}

export async function resetAllLearnedShelfLife(): Promise<ShelfLifeActionResult> {
  await requireUser();
  const household = await requireActiveHousehold();
  await db.transaction(async (tx) => {
    // Forget everything learned so far, including categories with no
    // adjustment yet: only items finished from now on count.
    await tx
      .update(households)
      .set({ shelfLifeResetAt: new Date() })
      .where(eq(households.id, household.id));
    await tx.delete(householdShelfLife).where(eq(householdShelfLife.householdId, household.id));
  });
  revalidate();
  return { ok: true, message: "Learned shelf life reset" };
}

export async function setLearnShelfLife(raw: unknown): Promise<ShelfLifeActionResult> {
  await requireUser();
  const parsed = z.boolean().safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Invalid input." };
  const household = await requireActiveHousehold();
  await db
    .update(households)
    .set({ learnShelfLife: parsed.data })
    .where(eq(households.id, household.id));
  revalidate();
  return {
    ok: true,
    message: parsed.data ? "Learning from your household" : "Using standard shelf life",
  };
}
