// Wording for recipe cards and the recipe page. Pure; tested in recipe-text.test.ts.

import { relativeDays } from "@/lib/expiry-status";

import { displayIngredientName } from "./ingredient-name";
import { URGENT_DAYS, type MatchedItem } from "./score";

/** "Great Value 2% milk" → "Milk", "Organic bananas 3 lb bag" → "Bananas": short enough for a card. */
export function shortItemName(itemName: string): string {
  const simple = displayIngredientName(itemName) || itemName.trim();
  return simple.charAt(0).toUpperCase() + simple.slice(1);
}

/**
 * "Uses 3 items expiring soon: Milk (today), Spinach (tomorrow), Eggs (in 3 days)",
 * or null when it uses none. At most 3 names, then "and N more".
 */
export function urgentLine(matched: readonly MatchedItem[]): string | null {
  const urgent = matched.filter((m) => m.daysLeft <= URGENT_DAYS);
  if (urgent.length === 0) return null;
  const names = urgent.slice(0, 3).map((m) => `${shortItemName(m.itemName)} (${relativeDays(m.daysLeft)})`);
  const more = urgent.length > 3 ? ` and ${urgent.length - 3} more` : "";
  const count = urgent.length === 1 ? "1 item" : `${urgent.length} items`;
  return `Uses ${count} expiring soon: ${names.join(", ")}${more}`;
}

/** "Uses 5 of your items · missing 2" / "Uses 1 of your items · nothing missing". */
export function usageLine(matchedCount: number, missingCount: number): string {
  const missing = missingCount === 0 ? "nothing missing" : `missing ${missingCount}`;
  return `Uses ${matchedCount} of your items · ${missing}`;
}

/** "45 min", "1 h 30 min". */
export function readyTime(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}
