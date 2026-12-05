import { boolean, index, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

import type { AiRecipe } from "../../lib/recipes/ai-recipe-shape";
import type { RecipeDetails, RecipeSummary } from "../../lib/recipes/types";
import { households } from "./households";
import { profiles } from "./profiles";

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

/**
 * AI-generated recipes (src/lib/recipes/ai-recipe.ts), per household, so they
 * have their own page and "I cooked this" works on them. One generated for
 * the same items (ingredient_hash) is reused for 24 hours.
 */
export const aiRecipes = pgTable(
  "ai_recipes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    // Null once the creator's account is deleted; the recipe stays with the household.
    createdBy: uuid("created_by").references(() => profiles.id, { onDelete: "set null" }),
    // ingredientHash() of the items the model was given.
    ingredientHash: text("ingredient_hash").notNull(),
    recipe: jsonb("recipe").$type<AiRecipe>().notNull(),
    // e.g. "gemini/gemini-3.1-flash-lite"
    model: text("model").notNull(),
    // True when someone pressed "Create a recipe…" (counts toward the daily
    // limit); false for the automatic fallback.
    onDemand: boolean("on_demand").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("ai_recipes_household_hash_created_idx").on(
      table.householdId,
      table.ingredientHash,
      table.createdAt,
    ),
    index("ai_recipes_household_created_idx").on(table.householdId, table.createdAt),
  ],
).enableRLS();

export type AiRecipeRow = typeof aiRecipes.$inferSelect;
