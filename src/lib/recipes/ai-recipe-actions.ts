"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireUser } from "@/lib/auth";
import { requireActiveHousehold } from "@/lib/household";
import { getActiveItems } from "@/lib/inventory";

import { AI_RECIPES_PER_DAY, aiRecipesLeft } from "./ai-fallback";
import { aiProblemMessage, countOnDemandToday, generateRecipe } from "./ai-recipe";
import { userToday } from "./recipes-server";

// "Create a recipe from my expiring food": always a NEW AI recipe (no 24-hour
// reuse), at most AI_RECIPES_PER_DAY per household per 24 hours, to stay
// inside the free Gemini tier.

export async function createAiRecipe(raw: {
  householdId: string;
}): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const user = await requireUser();
  const parsed = z.object({ householdId: z.uuid() }).safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Invalid household." };

  // Verifies membership (redirects to /login or /onboarding otherwise).
  const household = await requireActiveHousehold();
  if (parsed.data.householdId !== household.id) {
    return { ok: false, error: "You've switched households. Reload the page and try again." };
  }

  if (aiRecipesLeft(await countOnDemandToday(household.id)) === 0) {
    return {
      ok: false,
      error: `Your household has created ${AI_RECIPES_PER_DAY} AI recipes in the last 24 hours. You can make more tomorrow.`,
    };
  }

  const [items, day] = await Promise.all([getActiveItems(household.id), userToday(user.id)]);
  const result = await generateRecipe(items, {
    householdId: household.id,
    userId: user.id,
    day,
    onDemand: true,
  });
  if (result.status !== "ok") return { ok: false, error: aiProblemMessage(result.problem) };

  revalidatePath("/recipes");
  return { ok: true, id: result.row.id };
}
