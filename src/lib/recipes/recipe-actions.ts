"use server";

import { eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { db } from "@/db";
import { recipeRefreshes } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { requireActiveHousehold } from "@/lib/household";
import { getActiveItems } from "@/lib/inventory";

import { getSuggestions, recipeProblemMessage } from "./recipes-server";
import { userToday } from "@/lib/user-time";

// "Refresh" on /recipes: fetch new suggestions, skipping the 12-hour cache.
// Limited to once per 10 minutes per household (recipe_refreshes), to stay
// inside Spoonacular's daily quota.

const REFRESH_EVERY_MINUTES = 10;

export async function refreshRecipes(raw: {
  householdId: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await requireUser();
  const parsed = z.object({ householdId: z.uuid() }).safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Invalid household." };

  // Verifies membership (redirects to /login or /onboarding otherwise).
  const household = await requireActiveHousehold();
  if (parsed.data.householdId !== household.id) {
    return { ok: false, error: "You've switched households. Reload the page and try again." };
  }

  // Claim this household's refresh slot: only if the last one was 10+ minutes ago.
  const claimed = await db
    .insert(recipeRefreshes)
    .values({ householdId: household.id, refreshedAt: new Date() })
    .onConflictDoUpdate({
      target: recipeRefreshes.householdId,
      set: { refreshedAt: sql`now()` },
      setWhere: sql`${recipeRefreshes.refreshedAt} < now() - make_interval(mins => ${REFRESH_EVERY_MINUTES}::int)`,
    })
    .returning({ householdId: recipeRefreshes.householdId });

  if (claimed.length === 0) {
    const [last] = await db
      .select({ refreshedAt: recipeRefreshes.refreshedAt })
      .from(recipeRefreshes)
      .where(eq(recipeRefreshes.householdId, household.id));
    const waitMs = last
      ? last.refreshedAt.getTime() + REFRESH_EVERY_MINUTES * 60_000 - Date.now()
      : REFRESH_EVERY_MINUTES * 60_000;
    const minutes = Math.max(1, Math.ceil(waitMs / 60_000));
    return {
      ok: false,
      error: `Suggestions were just refreshed. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`,
    };
  }

  const [items, day] = await Promise.all([getActiveItems(household.id), userToday(user.id)]);
  const result = await getSuggestions(items, day, { refresh: true });
  revalidatePath("/recipes");
  if (result.status === "error") return { ok: false, error: recipeProblemMessage(result.problem) };
  return { ok: true };
}
