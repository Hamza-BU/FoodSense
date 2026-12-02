import "server-only";

import { eq, inArray, sql } from "drizzle-orm";

import { db } from "@/db";
import { profiles, recipeCache, recipeDetailsCache } from "@/db/schema";
import { isValidTimeZone } from "@/lib/digest";
import { today, type CalendarDate } from "@/lib/expiry";

import { toIngredientName } from "./ingredient-name";
import {
  meetsAcceptanceRule,
  rankRecipes,
  searchIngredients,
  type ScoredRecipe,
  type ScoringItem,
  type UsableItem,
} from "./score";
import { searchCacheKey } from "./spoonacular-parse";
import { findByIngredients, getRecipeInformation, SpoonacularError } from "./spoonacular";
import type { RecipeDetails, RecipeSummary } from "./types";

// Recipe suggestions for request code (pages, server actions). Everything
// from Spoonacular goes through the caches here, to stay inside the free
// daily quota:
// - searches ("find by ingredients"): recipe_cache, reused for 12 hours;
// - recipe details: recipe_details_cache, reused for 7 days.
// When Spoonacular fails (quota, outage), an older cached answer is used if
// there is one. Callers pass items already scoped to a membership-checked
// household.

const SEARCH_TTL_MS = 12 * 60 * 60 * 1000;
const DETAILS_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Results per search (Spoonacular charges a little per result). */
const SEARCH_RESULTS = 20;
/** The extra "urgent items only" search, when the first one found no recipe using 2+ of them. */
const URGENT_SEARCH_RESULTS = 10;
const URGENT_SEARCH_INGREDIENTS = 6;

/** The user's "today" in their saved timezone (the server runs in UTC). */
export async function userToday(userId: string): Promise<CalendarDate> {
  const [profile] = await db
    .select({ timezone: profiles.timezone })
    .from(profiles)
    .where(eq(profiles.id, userId))
    .limit(1);
  const zone = profile?.timezone;
  return today(zone && isValidTimeZone(zone) ? zone : "UTC");
}

export type RecipeProblem = "quota" | "not_configured" | "unavailable";

/** Friendly words for a problem (never raw error text). */
export function recipeProblemMessage(problem: RecipeProblem): string {
  switch (problem) {
    case "quota":
      return "Recipe suggestions are taking a break until tomorrow.";
    case "not_configured":
      return "Recipe suggestions aren't set up yet.";
    default:
      return "Recipe suggestions are unavailable right now. Please try again in a few minutes.";
  }
}

function problemFrom(error: unknown): RecipeProblem {
  if (error instanceof SpoonacularError) {
    if (error.kind === "quota") return "quota";
    if (error.kind === "not_configured") return "not_configured";
  }
  return "unavailable";
}

/**
 * A search, from the cache when it's under 12 hours old (unless `refresh`),
 * else from Spoonacular (and stored). If Spoonacular fails, an older cached
 * answer is used (stale: true); with none, the error is thrown.
 */
async function cachedSearch(
  ingredients: string[],
  options: { ranking: 1 | 2; number: number },
  refresh: boolean,
): Promise<{ recipes: RecipeSummary[]; stale: boolean }> {
  const key = searchCacheKey(ingredients, options);
  const [cached] = await db.select().from(recipeCache).where(eq(recipeCache.key, key)).limit(1);
  if (cached && !refresh && Date.now() - cached.createdAt.getTime() < SEARCH_TTL_MS) {
    return { recipes: cached.results, stale: false };
  }

  try {
    const recipes = await findByIngredients(ingredients, options);
    await db
      .insert(recipeCache)
      .values({ key, ingredients, results: recipes })
      .onConflictDoUpdate({
        target: recipeCache.key,
        set: { results: recipes, ingredients, createdAt: sql`now()` },
      });
    return { recipes, stale: false };
  } catch (error) {
    console.warn(`[FoodSense] recipe search failed: ${error instanceof Error ? error.message : error}`);
    if (cached) return { recipes: cached.results, stale: true };
    throw error;
  }
}

export type Suggestions =
  | { status: "no_items" }
  | {
      status: "ok";
      ranked: ScoredRecipe<RecipeSummary>[];
      urgent: UsableItem[];
      ruleApplies: boolean;
      /** Some results came from an older cache because Spoonacular failed. */
      stale: boolean;
      /** Ready times we already know (from the details cache), by recipe id. */
      readyMinutes: Record<number, number>;
    }
  | { status: "error"; problem: RecipeProblem; urgent: UsableItem[] };

/**
 * Ranked "use it up" recipes for these items (already scoped to the active
 * household). Searches with the soonest-expiring items. If 2+ items expire
 * within 3 days and no result uses 2+ of them, a second search with only
 * those items (ranking: most of them used) is merged in, so the top recipe
 * can meet the acceptance rule.
 */
export async function getSuggestions(
  items: readonly ScoringItem[],
  day: CalendarDate,
  { refresh = false }: { refresh?: boolean } = {},
): Promise<Suggestions> {
  const ingredients = searchIngredients(items, day);
  if (ingredients.length === 0) return { status: "no_items" };

  let urgent: UsableItem[] = [];
  try {
    const first = await cachedSearch(ingredients, { ranking: 2, number: SEARCH_RESULTS }, refresh);
    let recipes = first.recipes;
    let stale = first.stale;
    let result = rankRecipes(recipes, items, day);
    urgent = result.urgent;

    if (!meetsAcceptanceRule(result)) {
      const urgentNames = [...new Set(result.urgent.map((i) => toIngredientName(i.name)))]
        .filter(Boolean)
        .slice(0, URGENT_SEARCH_INGREDIENTS);
      try {
        const extra = await cachedSearch(
          urgentNames,
          { ranking: 1, number: URGENT_SEARCH_RESULTS },
          refresh,
        );
        const seen = new Set(recipes.map((r) => r.id));
        recipes = [...recipes, ...extra.recipes.filter((r) => !seen.has(r.id))];
        stale ||= extra.stale;
        result = rankRecipes(recipes, items, day);
      } catch (error) {
        // The first search still gives useful suggestions.
        console.warn(`[FoodSense] urgent recipe search failed: ${problemFrom(error)}`);
      }
    }

    return {
      status: "ok",
      ranked: result.ranked,
      urgent: result.urgent,
      ruleApplies: result.ruleApplies,
      stale,
      readyMinutes: await knownReadyMinutes(result.ranked.map((r) => r.id)),
    };
  } catch (error) {
    return { status: "error", problem: problemFrom(error), urgent };
  }
}

/** Ready times from the details cache only (no API calls for the list). */
async function knownReadyMinutes(ids: number[]): Promise<Record<number, number>> {
  if (ids.length === 0) return {};
  const rows = await db
    .select({ id: recipeDetailsCache.recipeId, details: recipeDetailsCache.details })
    .from(recipeDetailsCache)
    .where(inArray(recipeDetailsCache.recipeId, ids));
  const out: Record<number, number> = {};
  for (const row of rows) {
    if (row.details.readyInMinutes) out[row.id] = row.details.readyInMinutes;
  }
  return out;
}

export type DetailsResult =
  | { status: "ok"; details: RecipeDetails; stale: boolean }
  | { status: "not_found" }
  | { status: "error"; problem: RecipeProblem };

/** A recipe's details: cached for 7 days, fetched only when someone opens it. */
export async function getDetails(recipeId: number): Promise<DetailsResult> {
  const [cached] = await db
    .select()
    .from(recipeDetailsCache)
    .where(eq(recipeDetailsCache.recipeId, recipeId))
    .limit(1);
  if (cached && Date.now() - cached.createdAt.getTime() < DETAILS_TTL_MS) {
    return { status: "ok", details: cached.details, stale: false };
  }

  try {
    const details = await getRecipeInformation(recipeId);
    await db
      .insert(recipeDetailsCache)
      .values({ recipeId, details })
      .onConflictDoUpdate({
        target: recipeDetailsCache.recipeId,
        set: { details, createdAt: sql`now()` },
      });
    return { status: "ok", details, stale: false };
  } catch (error) {
    if (error instanceof SpoonacularError && error.kind === "not_found") return { status: "not_found" };
    console.warn(`[FoodSense] recipe details failed: ${error instanceof Error ? error.message : error}`);
    if (cached) return { status: "ok", details: cached.details, stale: true };
    return { status: "error", problem: problemFrom(error) };
  }
}
