// When /recipes generates an AI recipe automatically, and the daily limit for
// on-demand ones. Pure; tested in ai-fallback.test.ts.

/** On-demand AI recipes ("Create a recipe from my expiring food") per household per 24 hours. */
export const AI_RECIPES_PER_DAY = 5;

export type FallbackReason = "spoonacular_failed" | "no_results" | "no_urgent_match";

/**
 * Generate ONE AI recipe automatically when the household has usable food and:
 * - Spoonacular failed (out of quota, not set up, unavailable), or
 * - it returned no recipes, or
 * - 2+ items expire within 3 days but none of the recipes we have (Spoonacular
 *   plus the household's recent AI recipes) uses 2+ of them.
 * Null = no need.
 */
export function aiFallbackReason(input: {
  usableItems: number;
  spoonacular: "ok" | "failed";
  /** Recipes already ranked (Spoonacular + recent AI recipes). */
  candidates: number;
  ruleApplies: boolean;
  /** The top ranked recipe uses 2+ of the urgent items. */
  bestMeetsRule: boolean;
}): FallbackReason | null {
  if (input.usableItems === 0) return null;
  if (input.spoonacular === "failed") return "spoonacular_failed";
  if (input.candidates === 0) return "no_results";
  if (input.ruleApplies && !input.bestMeetsRule) return "no_urgent_match";
  return null;
}

/** How many on-demand AI recipes the household can still create (rolling 24 hours). */
export function aiRecipesLeft(createdInLast24h: number, limit = AI_RECIPES_PER_DAY): number {
  return Math.max(0, limit - createdInLast24h);
}
