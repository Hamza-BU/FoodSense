import { describe, expect, it } from "vitest";

import {
  meetsAcceptanceRule,
  MISSING_PENALTY,
  rankRecipes,
  searchIngredients,
  urgencyWeight,
  urgentItems,
  type ScoringItem,
} from "./score";

const TODAY = "2026-12-02";
const inDays = (n: number) => {
  const d = new Date(`${TODAY}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const item = (id: string, name: string, days: number, status: ScoringItem["status"] = "active"): ScoringItem => ({
  id,
  name,
  expiryDate: inDays(days),
  status,
});
const recipe = (id: number, title: string, ingredients: string[]) => ({ id, title, ingredients });

describe("urgencyWeight", () => {
  it("slides from 1.0 today down to 0.1 at 7+ days, and 0 when expired", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7, 30].map(urgencyWeight)).toEqual([
      1, 0.9, 0.75, 0.6, 0.45, 0.3, 0.2, 0.1, 0.1,
    ]);
    expect(urgencyWeight(-1)).toBe(0);
  });
});

describe("rankRecipes", () => {
  it("ACCEPTANCE: with 2+ items expiring within 3 days, the top recipe uses 2+ of them", () => {
    const items = [
      item("milk", "Great Value 2% milk", 0),
      item("spinach", "Baby spinach", 1),
      item("eggs", "Eggs", 2),
      item("chicken", "Chicken breasts", 6),
      item("rice", "Jasmine rice", 200),
      item("onion", "Onions", 20),
      item("garlic", "Garlic", 30),
    ];
    const recipes = [
      // Uses lots of the household's food, but only ONE urgent item: a high
      // raw score (0.9 + 0.2 + 0.1 + 0.1 + 0.1 = 1.4) with nothing missing.
      recipe(1, "Chicken fried rice", ["chicken breast", "spinach", "rice", "onion", "garlic"]),
      // Uses two urgent items but needs shopping: raw score 1.0 + 0.75 − 0.3 = 1.45.
      recipe(2, "Milk scrambled eggs", ["milk", "eggs", "chives", "butter", "bread"]),
      // Uses two urgent items, still more missing: 1.0 + 0.9 − 0.5 = 1.4.
      recipe(3, "Creamed spinach", ["milk", "spinach", "flour", "nutmeg", "parmesan", "shallot", "cream"]),
      // Uses nothing.
      recipe(4, "Beef stew", ["beef", "carrot", "potato"]),
    ];
    const result = rankRecipes(recipes, items, TODAY);

    expect(result.ruleApplies).toBe(true);
    expect(result.ranked[0].urgentUsed).toBeGreaterThanOrEqual(2);
    expect(meetsAcceptanceRule(result)).toBe(true);
    // Every tier-1 recipe ranks above every other recipe.
    const tiers = result.ranked.map((r) => r.tier);
    expect(tiers).toEqual([...tiers].sort((a, b) => b - a));
    expect(result.ranked.map((r) => r.id).slice(0, 2).sort()).toEqual([2, 3]);
    expect(result.ranked.at(-1)?.id).toBe(4);
  });

  it("the rule holds even when a non-urgent recipe has a much higher score", () => {
    const items = [
      item("a", "Milk", 3),
      item("b", "Spinach", 3),
      ...Array.from({ length: 12 }, (_, i) => item(`far${i}`, `Thing${i}`, 5)),
    ];
    const big = recipe(1, "Uses everything far", Array.from({ length: 12 }, (_, i) => `Thing${i}`).concat("milk"));
    const small = recipe(2, "Milk and spinach", ["milk", "spinach", "a", "b", "c", "d"]);
    const result = rankRecipes([big, small], items, TODAY);
    expect(result.ranked[0].id).toBe(2);
    expect(result.ranked[1].score).toBeGreaterThan(result.ranked[0].score);
  });

  it("doesn't apply the rule with fewer than 2 urgent items: plain score order", () => {
    const items = [item("milk", "Milk", 1), item("rice", "Rice", 100), item("onion", "Onion", 30)];
    const result = rankRecipes(
      [recipe(1, "Milk pudding", ["milk", "sugar", "vanilla"]), recipe(2, "Rice pilaf", ["rice", "onion"])],
      items,
      TODAY,
    );
    expect(result.ruleApplies).toBe(false);
    expect(result.ranked.every((r) => r.tier === 0)).toBe(true);
    // 0.9 − 0.2 = 0.7 beats 0.1 + 0.1 = 0.2.
    expect(result.ranked[0].id).toBe(1);
    expect(result.ranked[0].score).toBeCloseTo(0.9 - 2 * MISSING_PENALTY);
  });

  it("never uses expired or used-up items, and counts them as missing", () => {
    const items = [
      item("old", "Milk", -1),
      item("gone", "Spinach", 0, "used"),
      item("eggs", "Eggs", 1),
    ];
    const [ranked] = rankRecipes([recipe(1, "Omelette", ["eggs", "milk", "spinach"])], items, TODAY).ranked;
    expect(ranked.matched.map((m) => m.itemId)).toEqual(["eggs"]);
    expect(ranked.missing).toEqual(["milk", "spinach"]);
  });

  it("explains each match with the item and its days left, most urgent first", () => {
    const items = [item("s", "Baby spinach 5 oz", 1), item("m", "Great Value 2% milk", 0)];
    const [ranked] = rankRecipes([recipe(1, "Green smoothie", ["spinach", "whole milk", "banana"])], items, TODAY).ranked;
    expect(ranked.matched).toEqual([
      { itemId: "m", itemName: "Great Value 2% milk", ingredient: "whole milk", daysLeft: 0, weight: 1 },
      { itemId: "s", itemName: "Baby spinach 5 oz", ingredient: "spinach", daysLeft: 1, weight: 0.9 },
    ]);
    expect(ranked.missing).toEqual(["banana"]);
    expect(ranked.urgentUsed).toBe(2);
  });

  it("uses each item once, picking the most urgent of several matches", () => {
    const items = [item("milk-late", "Whole milk 1 gal", 9), item("milk-soon", "Milk", 1)];
    const [ranked] = rankRecipes([recipe(1, "Two milks", ["milk", "milk powder", "whole milk"])], items, TODAY).ranked;
    expect(ranked.matched.map((m) => m.itemId)).toEqual(["milk-soon", "milk-late"]);
    expect(ranked.missing).toEqual(["milk powder"]);
  });
});

describe("search inputs", () => {
  it("searches with the soonest-expiring usable items, simplified and deduplicated", () => {
    const items = [
      item("1", "Organic bananas", 4),
      item("2", "Great Value 2% milk", 0),
      item("3", "Whole milk", 1),
      item("4", "Old cheese", -2),
      item("5", "Eggs", 2),
    ];
    expect(searchIngredients(items, TODAY)).toEqual(["milk", "egg", "banana"]);
    expect(searchIngredients(items, TODAY, 2)).toEqual(["milk", "egg"]);
  });

  it("lists the items expiring within 3 days", () => {
    const items = [item("1", "Milk", 0), item("2", "Eggs", 3), item("3", "Rice", 4), item("4", "Old", -1)];
    expect(urgentItems(items, TODAY).map((i) => [i.id, i.daysLeft])).toEqual([
      ["1", 0],
      ["2", 3],
    ]);
  });
});
