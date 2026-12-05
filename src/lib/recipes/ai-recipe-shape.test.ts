import { describe, expect, it } from "vitest";

import {
  aiRecipeCandidate,
  aiRecipeInputItems,
  buildRecipePrompt,
  ingredientHash,
  isPantryStaple,
  normalizeAiRecipe,
  recipeJsonSchema,
  type AiRecipeInputItem,
} from "./ai-recipe-shape";
import { toIngredientName } from "./ingredient-name";
import { rankRecipes } from "./score";

const SPINACH = "aaaaaaaa-0000-4000-8000-000000000001";
const CHICKEN = "aaaaaaaa-0000-4000-8000-000000000002";
const RICE = "aaaaaaaa-0000-4000-8000-000000000003";

const items: AiRecipeInputItem[] = [
  { id: SPINACH, name: "baby spinach", quantity: 5, unit: "oz", daysLeft: 0 },
  { id: CHICKEN, name: "chicken breast", quantity: 2, unit: "item", daysLeft: 1 },
  { id: RICE, name: "jasmine rice", quantity: 1, unit: "kg", daysLeft: 120 },
];

function answer(overrides: Record<string, unknown> = {}) {
  return {
    title: "Chicken & spinach rice bowl",
    description: "A quick one-pan bowl.",
    servings: 2,
    ready_minutes: 30,
    ingredients: [
      { name: "chicken breast", amount: "2", inventory_item_id: "i2" },
      { name: "baby spinach", amount: "5 oz", inventory_item_id: "i1" },
      { name: "jasmine rice", amount: "1 cup", inventory_item_id: "i3" },
      { name: "olive oil", amount: "1 tbsp", inventory_item_id: null },
      { name: "lemon", amount: "1", inventory_item_id: null },
    ],
    steps: ["1. Cook the rice.", "Cook the chicken until it reaches 165°F / 74°C inside.", "Stir in the spinach."],
    tips: null,
    ...overrides,
  };
}

describe("normalizeAiRecipe", () => {
  it("keeps a well-formed recipe and maps refs back to item ids", () => {
    const recipe = normalizeAiRecipe(answer(), items);
    expect(recipe).toMatchObject({
      title: "Chicken & spinach rice bowl",
      servings: 2,
      readyMinutes: 30,
      tips: null,
      steps: ["Cook the rice.", "Cook the chicken until it reaches 165°F / 74°C inside.", "Stir in the spinach."],
    });
    expect(recipe?.ingredients.map((i) => i.itemId)).toEqual([CHICKEN, SPINACH, RICE, null, null]);
  });

  it("drops invented or repeated refs (never an item that wasn't given)", () => {
    const recipe = normalizeAiRecipe(
      answer({
        ingredients: [
          { name: "chicken", amount: "2", inventory_item_id: "i2" },
          { name: "more chicken", amount: "1", inventory_item_id: "i2" },
          { name: "milk", amount: "1 cup", inventory_item_id: "i9" },
          { name: "eggs", amount: "2", inventory_item_id: CHICKEN },
        ],
      }),
      items,
    );
    expect(recipe?.ingredients.map((i) => i.itemId)).toEqual([CHICKEN, null, null, null]);
  });

  it("fills missing optional fields with nulls and drops bad ingredients", () => {
    const recipe = normalizeAiRecipe(
      answer({ description: undefined, servings: "lots", ready_minutes: -5, tips: undefined, ingredients: [{ name: "" }, { amount: "1" }, { name: "rice" }] }),
      items,
    );
    expect(recipe).toMatchObject({ description: null, servings: null, readyMinutes: null, tips: null });
    expect(recipe?.ingredients).toEqual([{ name: "rice", amount: "", itemId: null }]);
  });

  it("rejects answers that aren't a usable recipe", () => {
    expect(normalizeAiRecipe(answer({ title: "  " }), items)).toBeNull();
    expect(normalizeAiRecipe(answer({ steps: [] }), items)).toBeNull();
    expect(normalizeAiRecipe(answer({ ingredients: [] }), items)).toBeNull();
    expect(normalizeAiRecipe(answer({ ingredients: "chicken" }), items)).toBeNull();
    expect(normalizeAiRecipe("not json", items)).toBeNull();
  });
});

describe("prompt and schema", () => {
  it("lists the items by ref with urgency, and the safety rules", () => {
    const prompt = buildRecipePrompt(items);
    expect(prompt).toContain("- i1: baby spinach, 5 oz, expires today (URGENT)");
    expect(prompt).toContain("- i2: chicken breast, 2, expires tomorrow (URGENT)");
    expect(prompt).toContain("- i3: jasmine rice, 1 kg, expires in 120 days");
    expect(prompt).toContain("Use at least 2 of the URGENT items");
    expect(prompt).toContain("165°F / 74°C");
    expect(prompt).not.toContain(SPINACH); // our ids never go to the model
  });

  it("limits inventory_item_id to the refs given (or null)", () => {
    const schema = recipeJsonSchema(items) as {
      properties: { ingredients: { items: { properties: { inventory_item_id: unknown } } } };
    };
    expect(schema.properties.ingredients.items.properties.inventory_item_id).toEqual({
      anyOf: [{ type: "string", enum: ["i1", "i2", "i3"] }, { type: "null" }],
    });
  });
});

describe("scoring an AI recipe with the same function", () => {
  it("uses the linked items, and doesn't count pantry staples as missing", () => {
    const recipe = normalizeAiRecipe(answer(), items)!;
    const today = "2026-12-02";
    const inventory = [
      { id: SPINACH, name: "Baby spinach 5 oz", expiryDate: "2026-12-02" },
      { id: CHICKEN, name: "Chicken breasts", expiryDate: "2026-12-03" },
      { id: RICE, name: "Jasmine rice", expiryDate: "2027-04-01" },
    ];
    const [scored] = rankRecipes([aiRecipeCandidate("ai-1", recipe)], inventory, today).ranked;
    expect(scored.matched.map((m) => m.itemId)).toEqual([SPINACH, CHICKEN, RICE]);
    expect(scored.missing).toEqual(["lemon"]); // olive oil is a staple
    expect(scored.urgentUsed).toBe(2);
  });

  it("knows the common staples", () => {
    expect(isPantryStaple("Olive oil")).toBe(true);
    expect(isPantryStaple("salt")).toBe(true);
    expect(isPantryStaple("kosher salt")).toBe(false);
    expect(isPantryStaple("garlic")).toBe(false);
  });
});

describe("inputs and the reuse key", () => {
  it("takes the most urgent items with simple names", () => {
    const picked = aiRecipeInputItems(
      [
        { id: "a", name: "Great Value 2% milk", quantity: 1, unit: "l", daysLeft: 0 },
        { id: "b", name: "Organic bananas", quantity: 6, unit: "item", daysLeft: 2 },
      ],
      toIngredientName,
      1,
    );
    expect(picked).toEqual([{ id: "a", name: "milk", quantity: 1, unit: "l", daysLeft: 0 }]);
  });

  it("gives the same hash for the same items in any order, and a new one when they change", () => {
    const reversed = [...items].reverse();
    expect(ingredientHash(items)).toBe(ingredientHash(reversed));
    expect(ingredientHash(items)).not.toBe(ingredientHash([{ ...items[0], daysLeft: 1 }, ...items.slice(1)]));
  });
});
