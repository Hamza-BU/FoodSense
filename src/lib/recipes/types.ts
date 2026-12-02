// Recipe shapes shared by the Spoonacular client, the cache tables and the
// pages. Pure types: safe to import anywhere (including the db schema).

/** A recipe from "find by ingredients": enough for a card and for scoring. */
export type RecipeSummary = {
  id: number;
  title: string;
  /** https image URL on Spoonacular's image host, or null. */
  image: string | null;
  /** Every ingredient name the recipe lists (used + missed), as Spoonacular names them. */
  ingredients: string[];
};

export type RecipeIngredient = {
  /** Plain name for matching, e.g. "baby spinach". */
  name: string;
  /** As written in the recipe, e.g. "2 cups baby spinach, chopped". */
  original: string;
};

/** A recipe's details, fetched only when someone opens it. */
export type RecipeDetails = {
  id: number;
  title: string;
  image: string | null;
  readyInMinutes: number | null;
  servings: number | null;
  /** The original recipe page. */
  sourceUrl: string | null;
  sourceName: string | null;
  /** Spoonacular's page for it (attribution link). */
  spoonacularUrl: string | null;
  /** Credit line required for some recipes, e.g. "Foodista.com – The Cooking Encyclopedia". */
  creditsText: string | null;
  ingredients: RecipeIngredient[];
  /** Plain-text steps, in order (no HTML). */
  steps: string[];
};
