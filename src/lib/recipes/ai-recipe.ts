import "server-only";

import { and, count, desc, eq, gt, sql } from "drizzle-orm";

import { db } from "@/db";
import { aiRecipes, type AiRecipeRow } from "@/db/schema";
import { AiError } from "@/lib/ai/errors";
import { generateJson } from "@/lib/ai/gemini";
import { geminiModelChain } from "@/lib/ai/models";
import type { CalendarDate } from "@/lib/expiry";
import type { InventoryListItem } from "@/lib/inventory";

import {
  aiRecipeInputItems,
  buildRecipePrompt,
  ingredientHash,
  normalizeAiRecipe,
  recipeJsonSchema,
} from "./ai-recipe-shape";
import { toIngredientName } from "./ingredient-name";
import { usableItems } from "./score";

// AI-generated recipes with Gemini (the shared client in src/lib/ai). Used as
// a fallback on /recipes and on demand ("Create a recipe from my expiring
// food"). Callers pass items already scoped to a membership-checked household.
// Only simple ingredient names, amounts and days left are sent to the model.

const REUSE_HOURS = 24;
/** A little variety (it's a recipe, not an extraction), still mostly predictable. */
const TEMPERATURE = 0.6;
/** Recent AI recipes shown in the list alongside Spoonacular's. */
const RECENT_SHOWN = 3;

export type AiProblem = "busy" | "not_configured" | "failed" | "no_items";

export function aiProblemMessage(problem: AiProblem): string {
  switch (problem) {
    case "busy":
      return "The recipe AI is busy right now. Please try again in a few minutes.";
    case "not_configured":
      return "AI recipes aren't set up yet.";
    case "no_items":
      return "Add some food that hasn't expired first.";
    default:
      return "We couldn't create a recipe this time. Please try again.";
  }
}

function problemFrom(error: unknown): AiProblem {
  if (error instanceof AiError) {
    if (error.kind === "not_configured") return "not_configured";
    if (error.kind === "rejected") return "failed";
    return "busy"; // unavailable, rate_limited, bad_response
  }
  return "failed";
}

export type GenerateResult =
  | { status: "ok"; row: AiRecipeRow; reused: boolean }
  | { status: "error"; problem: AiProblem };

/**
 * One AI recipe from the household's most urgent usable items (up to 12,
 * soonest first). Reuses one made for the same items in the last 24 hours,
 * unless `onDemand` (the button always makes a new one). Never throws: a busy
 * or failing AI is a result, so pages keep working.
 */
export async function generateRecipe(
  items: readonly InventoryListItem[],
  options: { householdId: string; userId: string; day: CalendarDate; onDemand?: boolean },
): Promise<GenerateResult> {
  const byId = new Map(items.map((item) => [item.id, item]));
  const usable = usableItems(items, options.day).map((u) => {
    const item = byId.get(u.id);
    return { id: u.id, name: u.name, daysLeft: u.daysLeft, quantity: item?.quantity ?? 1, unit: item?.unit ?? "item" };
  });
  const input = aiRecipeInputItems(usable, toIngredientName);
  if (input.length === 0) return { status: "error", problem: "no_items" };
  const hash = ingredientHash(input);

  if (!options.onDemand) {
    const [recent] = await db
      .select()
      .from(aiRecipes)
      .where(
        and(
          eq(aiRecipes.householdId, options.householdId),
          eq(aiRecipes.ingredientHash, hash),
          gt(aiRecipes.createdAt, sql`now() - make_interval(hours => ${REUSE_HOURS}::int)`),
        ),
      )
      .orderBy(desc(aiRecipes.createdAt))
      .limit(1);
    if (recent) return { status: "ok", row: recent, reused: true };
  }

  const models = geminiModelChain(process.env.GEMINI_RECIPE_MODEL, undefined);
  const started = performance.now();
  try {
    const { raw, model } = await generateJson({
      models,
      parts: [{ text: buildRecipePrompt(input) }],
      jsonSchema: recipeJsonSchema(input),
      temperature: TEMPERATURE,
      label: "recipe",
    });
    const recipe = normalizeAiRecipe(raw, input);
    if (!recipe) throw new AiError("bad_response", "The recipe didn't match the schema.");

    const [row] = await db
      .insert(aiRecipes)
      .values({
        householdId: options.householdId,
        createdBy: options.userId,
        ingredientHash: hash,
        recipe,
        model: `gemini/${model}`,
        onDemand: options.onDemand ?? false,
      })
      .returning();
    console.info(
      `[FoodSense] AI recipe "${recipe.title}" by ${model} in ${Math.round(performance.now() - started)} ms`,
    );
    return { status: "ok", row, reused: false };
  } catch (error) {
    console.warn(`[FoodSense] AI recipe failed: ${error instanceof Error ? error.message : error}`);
    return { status: "error", problem: problemFrom(error) };
  }
}

/** The household's AI recipes from the last 24 hours, newest first (at most 3). */
export async function getRecentAiRecipes(householdId: string): Promise<AiRecipeRow[]> {
  return db
    .select()
    .from(aiRecipes)
    .where(
      and(
        eq(aiRecipes.householdId, householdId),
        gt(aiRecipes.createdAt, sql`now() - make_interval(hours => ${REUSE_HOURS}::int)`),
      ),
    )
    .orderBy(desc(aiRecipes.createdAt))
    .limit(RECENT_SHOWN);
}

/** One AI recipe, only if it belongs to this (membership-checked) household. */
export async function getAiRecipe(householdId: string, id: string): Promise<AiRecipeRow | null> {
  const [row] = await db
    .select()
    .from(aiRecipes)
    .where(and(eq(aiRecipes.id, id), eq(aiRecipes.householdId, householdId)))
    .limit(1);
  return row ?? null;
}

/** On-demand AI recipes this household created in the last 24 hours. */
export async function countOnDemandToday(householdId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(aiRecipes)
    .where(
      and(
        eq(aiRecipes.householdId, householdId),
        eq(aiRecipes.onDemand, true),
        gt(aiRecipes.createdAt, sql`now() - interval '24 hours'`),
      ),
    );
  return row?.n ?? 0;
}
