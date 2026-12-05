// Ranking Spoonacular recipes and the household's AI recipes together, with
// the same scoring function (rankRecipes). Pure.

import type { CalendarDate } from "@/lib/expiry";

import { aiRecipeCandidate, type AiRecipe } from "./ai-recipe-shape";
import { rankRecipes, type ScoredRecipe, type ScoringItem } from "./score";
import type { RecipeSummary } from "./types";

export type ListCandidate = {
  id: number | string;
  title: string;
  ingredients: string[];
  links?: Record<string, string>;
  kind: "spoonacular" | "ai";
  image: string | null;
  href: string;
  /** Known ready time (AI recipes say it; Spoonacular's only once details are cached). */
  readyMinutes: number | null;
};

export type RankedEntry = ScoredRecipe<ListCandidate>;

export function rankAll(
  spoonacular: readonly RecipeSummary[],
  ai: readonly { id: string; recipe: AiRecipe }[],
  items: readonly ScoringItem[],
  day: CalendarDate,
  readyMinutes: Record<number, number> = {},
) {
  const seen = new Set<string>();
  const candidates: ListCandidate[] = [];
  for (const r of spoonacular) {
    candidates.push({
      id: r.id,
      title: r.title,
      ingredients: r.ingredients,
      kind: "spoonacular",
      image: r.image,
      href: `/recipes/${r.id}`,
      readyMinutes: readyMinutes[r.id] ?? null,
    });
  }
  for (const row of ai) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    candidates.push({
      ...aiRecipeCandidate(row.id, row.recipe),
      kind: "ai",
      image: null,
      href: `/recipes/ai/${row.id}`,
      readyMinutes: row.recipe.readyMinutes,
    });
  }
  return rankRecipes(candidates, items, day);
}
