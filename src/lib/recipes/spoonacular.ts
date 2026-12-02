import "server-only";

import { parseFindByIngredients, parseRecipeDetails } from "./spoonacular-parse";
import type { RecipeDetails, RecipeSummary } from "./types";

// Spoonacular API client (https://spoonacular.com/food-api). Server only:
// the key (SPOONACULAR_API_KEY) never reaches the browser, and it's sent in
// the x-api-key header, not the URL, so it doesn't end up in logs.
//
// Only plain ingredient names are ever sent (see toIngredientName), never
// anything about the user or household.
//
// The free plan has a daily quota (points). Callers cache everything
// (recipes-server.ts); a 402 means the quota is used up until tomorrow.

const BASE_URL = "https://api.spoonacular.com";
const TIMEOUT_MS = 8_000;

export type SpoonacularErrorKind =
  /** 402: daily quota used up. */
  | "quota"
  /** No key, or the key was refused (401/403). */
  | "not_configured"
  /** 429: too many requests per second/minute. */
  | "rate_limited"
  /** Network error, timeout, 5xx. */
  | "unavailable"
  /** The answer wasn't what we expect. */
  | "bad_response"
  /** 404: no such recipe. */
  | "not_found";

export class SpoonacularError extends Error {
  readonly kind: SpoonacularErrorKind;
  constructor(kind: SpoonacularErrorKind, message: string) {
    super(message);
    this.name = "SpoonacularError";
    this.kind = kind;
  }
}

async function get(path: string, params: Record<string, string>): Promise<unknown> {
  const apiKey = process.env.SPOONACULAR_API_KEY?.trim();
  if (!apiKey) throw new SpoonacularError("not_configured", "SPOONACULAR_API_KEY is not set.");

  const url = new URL(path, BASE_URL);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);

  let response: Response;
  try {
    response = await fetch(url, {
      headers: { "x-api-key": apiKey, accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch {
    throw new SpoonacularError("unavailable", "Couldn't reach Spoonacular (network or timeout).");
  }

  const status = response.status;
  if (status === 402) throw new SpoonacularError("quota", "Spoonacular daily quota used up (402).");
  if (status === 401 || status === 403) {
    throw new SpoonacularError("not_configured", `Spoonacular refused the API key (${status}).`);
  }
  if (status === 429) throw new SpoonacularError("rate_limited", "Spoonacular rate limit (429).");
  if (status === 404) throw new SpoonacularError("not_found", "Spoonacular: not found (404).");
  if (!response.ok) throw new SpoonacularError("unavailable", `Spoonacular error (${status}).`);

  try {
    return (await response.json()) as unknown;
  } catch {
    throw new SpoonacularError("bad_response", "Spoonacular returned invalid JSON.");
  }
}

/**
 * Recipes that use these ingredients. ranking 2 = fewest missing ingredients
 * first, 1 = most of these ingredients used. ignorePantry skips staples like
 * water, salt and flour.
 */
export async function findByIngredients(
  ingredients: readonly string[],
  { ranking, number }: { ranking: 1 | 2; number: number },
): Promise<RecipeSummary[]> {
  const raw = await get("/recipes/findByIngredients", {
    ingredients: ingredients.join(","),
    number: String(number),
    ranking: String(ranking),
    ignorePantry: "true",
  });
  const recipes = parseFindByIngredients(raw);
  if (!recipes) throw new SpoonacularError("bad_response", "Unexpected findByIngredients answer.");
  return recipes;
}

/** One recipe's details (ready time, servings, source, ingredients, steps). */
export async function getRecipeInformation(id: number): Promise<RecipeDetails> {
  const raw = await get(`/recipes/${id}/information`, { includeNutrition: "false" });
  const details = parseRecipeDetails(raw);
  if (!details) throw new SpoonacularError("bad_response", "Unexpected recipe information answer.");
  return details;
}
