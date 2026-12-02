import { integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

import type { RecipeDetails, RecipeSummary } from "../../lib/recipes/types";
import { households } from "./households";

// Recipe suggestions come from Spoonacular (src/lib/recipes/spoonacular.ts),
// whose free plan has a small daily quota, so answers are cached here. The
// caches hold only recipe data and plain ingredient names (never anything
// about a household), so they're shared by everyone. RLS on, no policies.

/**
 * "Find by ingredients" answers, keyed by a hash of the search (sorted
 * ingredient names + options; see searchCacheKey()). Reused for 12 hours.
 */
export const recipeCache = pgTable("recipe_cache", {
  key: text("key").primaryKey(),
  ingredients: text("ingredients").array().notNull(),
  results: jsonb("results").$type<RecipeSummary[]>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}).enableRLS();

/** A recipe's details (ready time, servings, instructions…). Reused for 7 days. */
export const recipeDetailsCache = pgTable("recipe_details_cache", {
  recipeId: integer("recipe_id").primaryKey(),
  details: jsonb("details").$type<RecipeDetails>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}).enableRLS();

/** When a household last pressed "Refresh" (limited to once per 10 minutes). */
export const recipeRefreshes = pgTable("recipe_refreshes", {
  householdId: uuid("household_id")
    .primaryKey()
    .references(() => households.id, { onDelete: "cascade" }),
  refreshedAt: timestamp("refreshed_at", { withTimezone: true }).notNull(),
}).enableRLS();
