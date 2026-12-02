import { describe, expect, it } from "vitest";

import {
  parseFindByIngredients,
  parseRecipeDetails,
  safeImageUrl,
  safeLink,
  searchCacheKey,
  stripHtml,
} from "./spoonacular-parse";

describe("parseFindByIngredients", () => {
  it("keeps id, title, a safe image and the used + missed ingredient names", () => {
    const recipes = parseFindByIngredients([
      {
        id: 716429,
        title: "Pasta with Garlic, Scallions, Cauliflower & Breadcrumbs",
        image: "https://img.spoonacular.com/recipes/716429-312x231.jpg",
        usedIngredients: [{ name: "Cauliflower", original: "1 head cauliflower" }],
        missedIngredients: [{ name: "garlic" }, { name: "scallions" }, { name: "cauliflower" }],
        likes: 209,
      },
    ]);
    expect(recipes).toEqual([
      {
        id: 716429,
        title: "Pasta with Garlic, Scallions, Cauliflower & Breadcrumbs",
        image: "https://img.spoonacular.com/recipes/716429-312x231.jpg",
        ingredients: ["cauliflower", "garlic", "scallions"],
      },
    ]);
  });

  it("drops bad entries and images from other hosts, and rejects non-lists", () => {
    const recipes = parseFindByIngredients([
      { id: 1, title: "Ok", image: "https://evil.example.com/a.jpg" },
      { id: "2", title: "Bad id" },
      { id: 3, title: "   " },
      null,
    ]);
    expect(recipes).toEqual([{ id: 1, title: "Ok", image: null, ingredients: [] }]);
    expect(parseFindByIngredients({ status: "failure" })).toBeNull();
  });
});

describe("parseRecipeDetails", () => {
  it("reads the details and the steps from analyzedInstructions", () => {
    const details = parseRecipeDetails({
      id: 716429,
      title: "Pasta",
      readyInMinutes: 45,
      servings: 2,
      sourceUrl: "https://fullbellysisters.blogspot.com/pasta.html",
      sourceName: "Full Belly Sisters",
      spoonacularSourceUrl: "https://spoonacular.com/pasta-716429",
      creditsText: "Full Belly Sisters",
      extendedIngredients: [
        { name: "butter", nameClean: "butter", original: "1 tbsp butter" },
        { name: "cauliflower florets", nameClean: null, original: "about 2 cups cauliflower" },
      ],
      analyzedInstructions: [{ name: "", steps: [{ number: 1, step: "Boil the pasta." }, { number: 2, step: "Add <b>garlic</b>." }] }],
      instructions: "<ol><li>ignored</li></ol>",
    });
    expect(details).toMatchObject({
      readyInMinutes: 45,
      servings: 2,
      sourceName: "Full Belly Sisters",
      ingredients: [
        { name: "butter", original: "1 tbsp butter" },
        { name: "cauliflower florets", original: "about 2 cups cauliflower" },
      ],
      steps: ["Boil the pasta.", "Add garlic."],
    });
  });

  it("falls back to plain-text instructions, and drops unsafe links", () => {
    const details = parseRecipeDetails({
      id: 1,
      title: "Soup",
      sourceUrl: "javascript:alert(1)",
      readyInMinutes: -5,
      analyzedInstructions: [],
      instructions: "<ol><li>Chop &amp; fry.</li><li>Simmer.</li></ol>",
    });
    expect(details).toMatchObject({ sourceUrl: null, readyInMinutes: null, steps: ["Chop & fry.", "Simmer."] });
    expect(parseRecipeDetails({ title: "No id" })).toBeNull();
  });
});

describe("helpers", () => {
  it("allows only https Spoonacular images and http(s) links", () => {
    expect(safeImageUrl("https://spoonacular.com/recipeImages/1-556x370.jpg")).not.toBeNull();
    expect(safeImageUrl("http://img.spoonacular.com/a.jpg")).toBeNull();
    expect(safeLink("http://example.com/recipe")).toBe("http://example.com/recipe");
    expect(safeLink("data:text/html,hi")).toBeNull();
  });

  it("strips HTML to plain text", () => {
    expect(stripHtml("<p>Mix &quot;well&quot;</p><p>Serve</p>")).toBe('Mix "well"\nServe');
  });

  it("makes the same cache key for the same ingredients in any order", () => {
    const opts = { ranking: 2 as const, number: 20 };
    expect(searchCacheKey(["milk", "Spinach"], opts)).toBe(searchCacheKey(["spinach", "milk", "milk"], opts));
    expect(searchCacheKey(["milk"], opts)).not.toBe(searchCacheKey(["milk"], { ranking: 1, number: 20 }));
    expect(searchCacheKey(["milk"], opts)).toMatch(/^[0-9a-f]{64}$/);
  });
});
