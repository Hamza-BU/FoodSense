// AI-generated recipes: the input list, the prompt, the JSON schema, and
// validating/cleaning the model's answer. Pure (zod + node:crypto); tested in
// ai-recipe-shape.test.ts. The call itself is in ai-recipe.ts (server only).
//
// The model sees the household's most urgent items as short refs ("i1",
// "i2"…), never our database ids: they're shorter, harder to garble, and we
// map them back ourselves. A ref the model makes up is dropped.

import { createHash } from "node:crypto";

import { z } from "zod";

import type { ItemUnit } from "@/db/constants";

import { ingredientTokens } from "./ingredient-name";
import { URGENT_DAYS } from "./score";

/** How many of the most urgent items the model is given. */
export const AI_RECIPE_ITEMS = 12;
const MAX_TITLE = 120;
const MAX_TEXT = 400;
const MAX_INGREDIENTS = 25;
const MAX_STEPS = 20;

/** One item offered to the model. */
export type AiRecipeInputItem = {
  /** inventory_items.id (never sent to the model). */
  id: string;
  /** Simple ingredient name (toIngredientName), e.g. "baby spinach". */
  name: string;
  quantity: number;
  unit: ItemUnit;
  daysLeft: number;
};

export type AiRecipeIngredient = {
  name: string;
  /** e.g. "200 g", "1 cup", "2". */
  amount: string;
  /** The inventory item it uses, or null (pantry staple / needs buying). */
  itemId: string | null;
};

/** A cleaned AI recipe, as stored in ai_recipes.recipe. */
export type AiRecipe = {
  title: string;
  description: string | null;
  servings: number | null;
  readyMinutes: number | null;
  ingredients: AiRecipeIngredient[];
  steps: string[];
  tips: string | null;
};

const ref = (index: number) => `i${index + 1}`;

function amountText(quantity: number, unit: ItemUnit): string {
  const q = Number.isInteger(quantity) ? String(quantity) : String(Math.round(quantity * 100) / 100);
  return unit === "item" ? q : `${q} ${unit}`;
}

function expiresText(daysLeft: number): string {
  if (daysLeft === 0) return "expires today";
  if (daysLeft === 1) return "expires tomorrow";
  return `expires in ${daysLeft} days`;
}

/** The prompt. Only ingredient names, amounts and days left: nothing personal. */
export function buildRecipePrompt(items: readonly AiRecipeInputItem[]): string {
  const list = items
    .map((item, i) => {
      const urgent = item.daysLeft <= URGENT_DAYS ? " (URGENT)" : "";
      return `- ${ref(i)}: ${item.name}, ${amountText(item.quantity, item.unit)}, ${expiresText(item.daysLeft)}${urgent}`;
    })
    .join("\n");
  const urgentCount = items.filter((i) => i.daysLeft <= URGENT_DAYS).length;

  return `You help a home cook use up food before it goes off. Create ONE recipe from the food below and return JSON matching the schema.

Food in the kitchen (ref: ingredient, amount, when it expires):
${list}

Rules:
- ${
    urgentCount >= 2
      ? "Use at least 2 of the URGENT items (they expire within 3 days)."
      : "Use the URGENT item if there is one, and otherwise the items that expire soonest."
  }
- Use only the food listed plus common pantry staples (salt, pepper, cooking oil, water, basic dried spices). Avoid anything else that would need buying; if something is essential, keep it to 2 ingredients at most.
- Keep it simple and home-cook friendly, about 30 minutes if possible.
- Food safety: for meat, poultry, seafood and eggs, say in the steps how to cook them safely, e.g. cook chicken and turkey to 165°F / 74°C, ground meat to 160°F / 71°C, whole cuts of beef, pork or lamb to 145°F / 63°C (then rest 3 minutes), fish to 145°F / 63°C, and eggs until the yolk and white are firm.
- ingredients: every ingredient the recipe needs. inventory_item_id is the ref of the listed food it uses (like "i2"), or null for pantry staples and anything that needs buying. Use only refs from the list above; never make one up. Use each ref at most once.
- amount: short, like "200 g", "1 cup" or "2".
- steps: short, clear, in order, without numbers at the start.
- description: one sentence. tips: one short optional tip (storage, swaps), or null.
- servings and ready_minutes: whole numbers.`;
}

/** JSON Schema (the subset Gemini's structured output supports). */
export function recipeJsonSchema(items: readonly AiRecipeInputItem[]): Record<string, unknown> {
  const refs = items.map((_, i) => ref(i));
  return {
    type: "object",
    properties: {
      title: { type: "string" },
      description: { type: "string" },
      servings: { type: "integer" },
      ready_minutes: { type: "integer" },
      ingredients: {
        type: "array",
        items: {
          type: "object",
          properties: {
            name: { type: "string" },
            amount: { type: "string" },
            inventory_item_id: refs.length
              ? { anyOf: [{ type: "string", enum: refs }, { type: "null" }] }
              : { type: "null" },
          },
          required: ["name", "amount", "inventory_item_id"],
          propertyOrdering: ["name", "amount", "inventory_item_id"],
        },
      },
      steps: { type: "array", items: { type: "string" } },
      tips: { type: ["string", "null"] },
    },
    required: ["title", "description", "servings", "ready_minutes", "ingredients", "steps", "tips"],
    propertyOrdering: [
      "title",
      "description",
      "servings",
      "ready_minutes",
      "ingredients",
      "steps",
      "tips",
    ],
  };
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/\s+/g, " ").trim();
  return cleaned ? cleaned.slice(0, max) : null;
}

function wholeNumber(value: unknown, max: number): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) && n >= 1 && n <= max ? Math.round(n) : null;
}

const answerSchema = z.object({
  title: z.unknown(),
  description: z.unknown().optional(),
  servings: z.unknown().optional(),
  ready_minutes: z.unknown().optional(),
  ingredients: z.array(z.unknown()).max(200),
  steps: z.array(z.unknown()).max(200),
  tips: z.unknown().optional(),
});

const ingredientSchema = z.object({
  name: z.unknown(),
  amount: z.unknown().optional(),
  inventory_item_id: z.unknown().optional(),
});

/**
 * Validates the model's answer and maps refs back to item ids. Lenient per
 * field (bad servings → null), strict on what makes a recipe: a title, at
 * least one ingredient and one step, else null. A ref that isn't in the list
 * given (or that's used twice) becomes null: never an invented item.
 */
export function normalizeAiRecipe(
  raw: unknown,
  items: readonly AiRecipeInputItem[],
): AiRecipe | null {
  const parsed = answerSchema.safeParse(raw);
  if (!parsed.success) return null;
  const a = parsed.data;
  const title = text(a.title, MAX_TITLE);
  if (!title) return null;

  const idByRef = new Map(items.map((item, i) => [ref(i), item.id]));
  const usedRefs = new Set<string>();
  const ingredients: AiRecipeIngredient[] = [];
  for (const rawIngredient of a.ingredients) {
    const ing = ingredientSchema.safeParse(rawIngredient);
    if (!ing.success) continue;
    const name = text(ing.data.name, 80);
    if (!name) continue;
    const refValue = typeof ing.data.inventory_item_id === "string" ? ing.data.inventory_item_id.trim() : "";
    let itemId: string | null = null;
    if (idByRef.has(refValue) && !usedRefs.has(refValue)) {
      itemId = idByRef.get(refValue) ?? null;
      usedRefs.add(refValue);
    }
    ingredients.push({ name, amount: text(ing.data.amount, 40) ?? "", itemId });
    if (ingredients.length >= MAX_INGREDIENTS) break;
  }

  const steps = a.steps
    .map((s) => text(s, MAX_TEXT * 2))
    .filter((s): s is string => s !== null)
    // "1. Chop…" → "Chop…": we number them ourselves.
    .map((s) => s.replace(/^(?:step\s*)?\d+[.):]\s*/i, ""))
    .filter(Boolean)
    .slice(0, MAX_STEPS);

  if (ingredients.length === 0 || steps.length === 0) return null;

  return {
    title,
    description: text(a.description, MAX_TEXT),
    servings: wholeNumber(a.servings, 50),
    readyMinutes: wholeNumber(a.ready_minutes, 24 * 60),
    ingredients,
    steps,
    tips: text(a.tips, MAX_TEXT),
  };
}

/**
 * Staples a recipe can assume (like Spoonacular's ignorePantry): not counted
 * as missing when scoring, but still listed under "You'll need".
 */
const PANTRY_STAPLES = new Set([
  "salt",
  "pepper",
  "black pepper",
  "salt pepper",
  "oil",
  "olive oil",
  "vegetable oil",
  "canola oil",
  "cooking oil",
  "cooking spray",
  "water",
  "sugar",
  "flour",
  "baking soda",
  "baking powder",
  "garlic powder",
  "onion powder",
  "paprika",
  "cumin",
  "chili powder",
  "chili flake",
  "red pepper flake",
  "oregano",
  "dried oregano",
  "thyme",
  "dried thyme",
  "cinnamon",
  "italian seasoning",
  "bay leaf",
  "nutmeg",
]);

export function isPantryStaple(name: string): boolean {
  return PANTRY_STAPLES.has(ingredientTokens(name).join(" "));
}

/** An AI recipe as a scoring candidate: staples left out, linked items kept. */
export function aiRecipeCandidate<T extends string | number>(
  id: T,
  recipe: AiRecipe,
): { id: T; title: string; ingredients: string[]; links: Record<string, string> } {
  const ingredients: string[] = [];
  const links: Record<string, string> = {};
  for (const ing of recipe.ingredients) {
    if (!ing.itemId && isPantryStaple(ing.name)) continue;
    ingredients.push(ing.name);
    if (ing.itemId) links[ing.name] = ing.itemId;
  }
  return { id, title: recipe.title, ingredients, links };
}

/**
 * The key for reusing a recipe for 24 hours: the same items (by id, name,
 * amount and days left) in any order give the same hash.
 */
export function ingredientHash(items: readonly AiRecipeInputItem[]): string {
  const parts = items
    .map((i) => `${i.id}|${i.name}|${i.quantity}|${i.unit}|${i.daysLeft}`)
    .sort();
  return createHash("sha256").update(JSON.stringify({ v: 1, parts })).digest("hex");
}

/** Pick and describe the items the model is given: the most urgent usable ones. */
export function aiRecipeInputItems(
  usable: readonly { id: string; name: string; quantity: number; unit: ItemUnit; daysLeft: number }[],
  toName: (itemName: string) => string,
  limit = AI_RECIPE_ITEMS,
): AiRecipeInputItem[] {
  const out: AiRecipeInputItem[] = [];
  for (const item of usable) {
    const name = toName(item.name);
    if (!name) continue;
    out.push({ id: item.id, name, quantity: item.quantity, unit: item.unit, daysLeft: item.daysLeft });
    if (out.length >= limit) break;
  }
  return out;
}
