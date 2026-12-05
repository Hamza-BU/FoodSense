// Ranking "use it up" recipes. Pure; tested in score.test.ts.
//
// Each usable item (active, not expired) gets an urgency weight from its days
// left; a recipe scores the weights of the items it uses, minus a small
// penalty per ingredient the household doesn't have. On top of that, the
// acceptance rule: when 2+ items expire within 3 days, every recipe that uses
// 2+ of them ranks above every recipe that doesn't.

import { daysBetween, type CalendarDate } from "@/lib/expiry";

import { ingredientMatches, toIngredientName } from "./ingredient-name";

/** "Expiring soon" for the acceptance rule and the "Use these first" chips. */
export const URGENT_DAYS = 3;
/** Points taken off per ingredient the household doesn't have. */
export const MISSING_PENALTY = 0.1;
/** How many of the soonest-expiring items go into the recipe search. */
export const SEARCH_INGREDIENTS = 10;

/**
 * Urgency by days left: today 1.0, tomorrow 0.9, then 0.75, 0.6, 0.45, 0.3,
 * 0.2 (6 days), and 0.1 from 7 days on. Expired items: 0 (never used).
 * Steep over the first 3 days, so food about to go off dominates the ranking;
 * a week out it still counts a little (using it is better than buying more).
 */
const WEIGHTS = [1, 0.9, 0.75, 0.6, 0.45, 0.3, 0.2];
const FAR_WEIGHT = 0.1;

export function urgencyWeight(daysLeft: number): number {
  if (daysLeft < 0) return 0;
  return WEIGHTS[daysLeft] ?? FAR_WEIGHT;
}

/** An inventory item, as far as scoring is concerned. */
export type ScoringItem = {
  id: string;
  name: string;
  expiryDate: CalendarDate;
  /** Only "active" items count. */
  status?: "active" | "used" | "wasted";
};

/** A recipe to rank: its ingredient names (Spoonacular: used + missed). */
export type CandidateRecipe = {
  /** Spoonacular recipe id (number) or ai_recipes.id (string). */
  id: number | string;
  title: string;
  ingredients: string[];
  /**
   * Ingredient name → inventory item id, when the recipe already says which
   * item it uses (AI recipes). Such an ingredient takes that item if it's
   * still usable; otherwise it's matched by name like any other.
   */
  links?: Record<string, string>;
};

export type MatchedItem = {
  itemId: string;
  itemName: string;
  /** The recipe's name for it, e.g. "baby spinach". */
  ingredient: string;
  daysLeft: number;
  weight: number;
};

export type ScoredRecipe<R extends CandidateRecipe> = R & {
  score: number;
  /** Inventory items the recipe uses, most urgent first. */
  matched: MatchedItem[];
  /** Recipe ingredients the household doesn't have (expired ones included). */
  missing: string[];
  /** How many matched items expire within URGENT_DAYS. */
  urgentUsed: number;
  /** 1 = uses 2+ urgent items while the acceptance rule applies. */
  tier: 0 | 1;
};

export type UsableItem = ScoringItem & { daysLeft: number };

/** Active, not expired, soonest first (then by name). */
export function usableItems(items: readonly ScoringItem[], today: CalendarDate): UsableItem[] {
  return items
    .filter((item) => (item.status ?? "active") === "active")
    .map((item) => ({ ...item, daysLeft: daysBetween(today, item.expiryDate) }))
    .filter((item) => item.daysLeft >= 0)
    .sort((a, b) => a.daysLeft - b.daysLeft || a.name.localeCompare(b.name));
}

/** Items expiring within URGENT_DAYS ("Use these first"). */
export function urgentItems(items: readonly ScoringItem[], today: CalendarDate): UsableItem[] {
  return usableItems(items, today).filter((item) => item.daysLeft <= URGENT_DAYS);
}

/**
 * The ingredient names to search with: the soonest-expiring usable items,
 * simplified (toIngredientName) and deduplicated, at most `limit`.
 */
export function searchIngredients(
  items: readonly ScoringItem[],
  today: CalendarDate,
  limit = SEARCH_INGREDIENTS,
): string[] {
  const names: string[] = [];
  for (const item of usableItems(items, today)) {
    const name = toIngredientName(item.name);
    if (name && !names.includes(name)) names.push(name);
    if (names.length >= limit) break;
  }
  return names;
}

/** For each recipe ingredient, the most urgent matching item not used yet. */
function matchRecipe(recipe: CandidateRecipe, usable: readonly UsableItem[]) {
  const used = new Set<string>();
  const matched: MatchedItem[] = [];
  const missing: string[] = [];
  const seen = new Set<string>();

  for (const ingredient of recipe.ingredients) {
    const key = ingredient.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const linkedId = recipe.links?.[ingredient];
    const linked = linkedId ? usable.find((i) => i.id === linkedId && !used.has(i.id)) : undefined;
    // usable is sorted soonest first, so the first match is the most urgent.
    const item =
      linked ?? usable.find((i) => !used.has(i.id) && ingredientMatches(ingredient, i.name));
    if (!item) {
      missing.push(ingredient);
      continue;
    }
    used.add(item.id);
    matched.push({
      itemId: item.id,
      itemName: item.name,
      ingredient,
      daysLeft: item.daysLeft,
      weight: urgencyWeight(item.daysLeft),
    });
  }
  matched.sort((a, b) => a.daysLeft - b.daysLeft);
  return { matched, missing };
}

/**
 * Scores and ranks recipes for these items, best first.
 * - score = Σ urgency weights of the items used − MISSING_PENALTY × missing.
 * - Acceptance rule: with 2+ items expiring within URGENT_DAYS, recipes that
 *   use 2+ of them (tier 1) rank above all others, whatever their score.
 * - Ties: fewer missing ingredients, then more items used, then title.
 */
export function rankRecipes<R extends CandidateRecipe>(
  recipes: readonly R[],
  items: readonly ScoringItem[],
  today: CalendarDate,
): { ranked: ScoredRecipe<R>[]; urgent: UsableItem[]; ruleApplies: boolean } {
  const usable = usableItems(items, today);
  const urgent = usable.filter((item) => item.daysLeft <= URGENT_DAYS);
  const ruleApplies = urgent.length >= 2;

  const ranked = recipes.map((recipe): ScoredRecipe<R> => {
    const { matched, missing } = matchRecipe(recipe, usable);
    const urgentUsed = matched.filter((m) => m.daysLeft <= URGENT_DAYS).length;
    const raw = matched.reduce((sum, m) => sum + m.weight, 0) - MISSING_PENALTY * missing.length;
    return {
      ...recipe,
      score: Math.round(raw * 1000) / 1000,
      matched,
      missing,
      urgentUsed,
      tier: ruleApplies && urgentUsed >= 2 ? 1 : 0,
    };
  });

  ranked.sort(
    (a, b) =>
      b.tier - a.tier ||
      b.score - a.score ||
      a.missing.length - b.missing.length ||
      b.matched.length - a.matched.length ||
      a.title.localeCompare(b.title) ||
      String(a.id).localeCompare(String(b.id)),
  );
  return { ranked, urgent, ruleApplies };
}

/** True if at least one recipe satisfies the acceptance rule (or it doesn't apply). */
export function meetsAcceptanceRule(result: { ranked: { tier: 0 | 1 }[]; ruleApplies: boolean }): boolean {
  return !result.ruleApplies || result.ranked[0]?.tier === 1;
}
