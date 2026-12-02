// Validating and cleaning Spoonacular's answers. Pure (zod only); tested in
// spoonacular-parse.test.ts. Lenient per field (a bad field gets a safe
// default), strict on the overall shape (not an array/object → null).

import { createHash } from "node:crypto";

import { z } from "zod";

import type { RecipeDetails, RecipeIngredient, RecipeSummary } from "./types";

/** Image hosts we show (also allowed in next.config.ts). */
export const RECIPE_IMAGE_HOSTS = ["img.spoonacular.com", "spoonacular.com"];
const MAX_TITLE = 200;
const MAX_INGREDIENTS = 60;
const MAX_STEPS = 60;

function text(value: unknown, max = 500): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/\s+/g, " ").trim();
  return cleaned ? cleaned.slice(0, max) : null;
}

function positiveInt(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value < 100_000
    ? value
    : null;
}

/** Only https images from Spoonacular's image hosts. */
export function safeImageUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && RECIPE_IMAGE_HOSTS.includes(url.hostname)
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

/** Only http(s) links (a recipe's source could be any site, but never javascript:). */
export function safeLink(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

const ingredientSchema = z.object({ name: z.unknown(), original: z.unknown().optional() });

function ingredientNames(lists: unknown[]): string[] {
  const names: string[] = [];
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const raw of list) {
      const parsed = ingredientSchema.safeParse(raw);
      if (!parsed.success) continue;
      const name = text(parsed.data.name, 100)?.toLowerCase();
      if (name && !names.includes(name)) names.push(name);
      if (names.length >= MAX_INGREDIENTS) return names;
    }
  }
  return names;
}

const summarySchema = z.object({
  id: z.number().int().positive(),
  title: z.unknown(),
  image: z.unknown().optional(),
  usedIngredients: z.unknown().optional(),
  missedIngredients: z.unknown().optional(),
});

/** "Find by ingredients" → recipes (bad entries dropped). Null if it isn't a list. */
export function parseFindByIngredients(raw: unknown): RecipeSummary[] | null {
  if (!Array.isArray(raw)) return null;
  const recipes: RecipeSummary[] = [];
  for (const entry of raw) {
    const parsed = summarySchema.safeParse(entry);
    if (!parsed.success) continue;
    const title = text(parsed.data.title, MAX_TITLE);
    if (!title) continue;
    recipes.push({
      id: parsed.data.id,
      title,
      image: safeImageUrl(parsed.data.image),
      ingredients: ingredientNames([parsed.data.usedIngredients, parsed.data.missedIngredients]),
    });
  }
  return recipes;
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  "#39": "'",
};

/** HTML → plain text: tags removed, a few entities decoded. Never rendered as HTML. */
export function stripHtml(html: string): string {
  return html
    .replace(/<\s*(?:br|\/p|\/li|\/ol|\/ul|\/h\d)\s*\/?>/gi, "\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(#?\w+);/g, (match, name: string) => ENTITIES[name] ?? match)
    .replace(/[ \t]+/g, " ")
    .replace(/ +([.,;:!?])/g, "$1")
    .replace(/ *\n */g, "\n")
    .trim();
}

const stepSchema = z.object({ step: z.unknown() });

function stepsFrom(analyzed: unknown, instructions: unknown): string[] {
  const steps: string[] = [];
  if (Array.isArray(analyzed)) {
    for (const block of analyzed) {
      const list = (block as { steps?: unknown })?.steps;
      if (!Array.isArray(list)) continue;
      for (const raw of list) {
        const parsed = stepSchema.safeParse(raw);
        const step = parsed.success ? text(parsed.data.step, 2000) : null;
        if (step) steps.push(stripHtml(step));
      }
    }
  }
  if (steps.length === 0 && typeof instructions === "string") {
    // Plain instructions: one step per line (or per <li>).
    for (const line of stripHtml(instructions).split("\n")) {
      const step = text(line, 2000);
      if (step) steps.push(step);
    }
  }
  return steps.filter(Boolean).slice(0, MAX_STEPS);
}

const detailsSchema = z.object({
  id: z.number().int().positive(),
  title: z.unknown(),
  image: z.unknown().optional(),
  readyInMinutes: z.unknown().optional(),
  servings: z.unknown().optional(),
  sourceUrl: z.unknown().optional(),
  sourceName: z.unknown().optional(),
  spoonacularSourceUrl: z.unknown().optional(),
  creditsText: z.unknown().optional(),
  extendedIngredients: z.unknown().optional(),
  analyzedInstructions: z.unknown().optional(),
  instructions: z.unknown().optional(),
});

const extendedSchema = z.object({
  name: z.unknown().optional(),
  nameClean: z.unknown().optional(),
  original: z.unknown().optional(),
});

/** Recipe information → our details. Null if it isn't a recipe. */
export function parseRecipeDetails(raw: unknown): RecipeDetails | null {
  const parsed = detailsSchema.safeParse(raw);
  if (!parsed.success) return null;
  const d = parsed.data;
  const title = text(d.title, MAX_TITLE);
  if (!title) return null;

  const ingredients: RecipeIngredient[] = [];
  if (Array.isArray(d.extendedIngredients)) {
    for (const rawIngredient of d.extendedIngredients) {
      const ing = extendedSchema.safeParse(rawIngredient);
      if (!ing.success) continue;
      const name = (text(ing.data.nameClean, 100) ?? text(ing.data.name, 100))?.toLowerCase();
      if (!name) continue;
      ingredients.push({ name, original: text(ing.data.original, 300) ?? name });
      if (ingredients.length >= MAX_INGREDIENTS) break;
    }
  }

  return {
    id: d.id,
    title,
    image: safeImageUrl(d.image),
    readyInMinutes: positiveInt(d.readyInMinutes),
    servings: positiveInt(d.servings),
    sourceUrl: safeLink(d.sourceUrl),
    sourceName: text(d.sourceName, 100),
    spoonacularUrl: safeLink(d.spoonacularSourceUrl),
    creditsText: text(d.creditsText, 300),
    ingredients,
    steps: stepsFrom(d.analyzedInstructions, d.instructions),
  };
}

/**
 * Cache key for a search: the same ingredients in any order (and the same
 * options) give the same key.
 */
export function searchCacheKey(
  ingredients: readonly string[],
  options: { ranking: 1 | 2; number: number },
): string {
  const sorted = [...new Set(ingredients.map((i) => i.trim().toLowerCase()).filter(Boolean))].sort();
  return createHash("sha256")
    .update(JSON.stringify({ v: 1, ranking: options.ranking, number: options.number, sorted }))
    .digest("hex");
}
