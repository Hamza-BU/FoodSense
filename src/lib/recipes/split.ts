// "You have" / "You'll need" for a recipe page, with the same matching as the
// ranking (rankRecipes: each item once, most urgent first, linked items for
// AI recipes). Pure.

import type { CalendarDate } from "@/lib/expiry";

import { rankRecipes, type MatchedItem, type ScoringItem } from "./score";

export type SplitIngredient = {
  /** Name used for matching, e.g. "baby spinach". */
  name: string;
  /** What to show, e.g. "2 cups baby spinach, chopped". */
  text: string;
  /** The inventory item an AI recipe says it uses. */
  itemId?: string | null;
  /** Shown under "You'll need" with a "pantry" note; never matched. */
  staple?: boolean;
};

export type SplitItem<I> = { ingredient: SplitIngredient; match: MatchedItem; item: I };

export function splitIngredients<I extends ScoringItem>(
  ingredients: readonly SplitIngredient[],
  items: readonly I[],
  day: CalendarDate,
): { have: SplitItem<I>[]; need: SplitIngredient[] } {
  const matchable = ingredients.filter((i) => !i.staple);
  const links: Record<string, string> = {};
  for (const i of matchable) if (i.itemId) links[i.name] = i.itemId;

  const [scored] = rankRecipes(
    [{ id: 0, title: "", ingredients: matchable.map((i) => i.name), links }],
    items,
    day,
  ).ranked;
  const matchBy = new Map(scored.matched.map((m) => [m.ingredient, m]));
  const itemBy = new Map(items.map((item) => [item.id, item]));

  const have: SplitItem<I>[] = [];
  const need: SplitIngredient[] = [];
  const taken = new Set<string>();
  for (const ingredient of ingredients) {
    const match = ingredient.staple ? undefined : matchBy.get(ingredient.name);
    const item = match ? itemBy.get(match.itemId) : undefined;
    if (match && item && !taken.has(match.itemId)) {
      taken.add(match.itemId);
      have.push({ ingredient, match, item });
    } else {
      need.push(ingredient);
    }
  }
  return { have, need };
}
