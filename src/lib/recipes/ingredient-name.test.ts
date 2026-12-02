import { describe, expect, it } from "vitest";

import { ingredientMatches, ingredientTokens, singular, toIngredientName } from "./ingredient-name";

describe("toIngredientName", () => {
  it("drops brands, sizes, percentages and 'organic'", () => {
    expect(toIngredientName("Great Value 2% milk")).toBe("milk");
    expect(toIngredientName("GV 2% MLK GAL")).toBe("mlk gal");
    expect(toIngredientName("Organic bananas")).toBe("banana");
    expect(toIngredientName("Gala apples 3 lb bag")).toBe("gala apple");
    expect(toIngredientName("Raspberries 5-6oz")).toBe("raspberry");
    expect(toIngredientName("Kirkland Signature large eggs 24 ct")).toBe("egg");
    expect(toIngredientName("Trader Joe's Baby Spinach 6 oz")).toBe("baby spinach");
  });

  it("makes simple plurals singular", () => {
    expect(toIngredientName("Tomatoes")).toBe("tomato");
    expect(toIngredientName("Blueberries")).toBe("blueberry");
    expect(toIngredientName("Medium Hass avocados")).toBe("hass avocado");
    expect(toIngredientName("Chicken breasts, boneless skinless")).toBe("chicken breast");
    expect(toIngredientName("Hummus")).toBe("hummus");
    expect(toIngredientName("Asparagus")).toBe("asparagus");
  });

  it("keeps only letters and spaces, and something even if it's all noise", () => {
    expect(toIngredientName("Sam's leftover lasagna!!")).toBe("sam leftover lasagna");
    expect(toIngredientName("Fresh")).toBe("fresh");
    expect(toIngredientName("x".repeat(80))).toHaveLength(40);
  });
});

describe("singular", () => {
  it("handles the common endings", () => {
    expect(singular("berries")).toBe("berry");
    expect(singular("potatoes")).toBe("potato");
    expect(singular("peaches")).toBe("peach");
    expect(singular("leaves")).toBe("leaf");
    expect(singular("onions")).toBe("onion");
    expect(singular("glass")).toBe("glass");
    expect(singular("egg")).toBe("egg");
  });
});

describe("ingredientMatches", () => {
  it("matches the same ingredient described differently", () => {
    expect(ingredientMatches("baby spinach", "Spinach")).toBe(true);
    expect(ingredientMatches("spinach", "Baby spinach")).toBe(true);
    expect(ingredientMatches("whole milk", "Great Value 2% milk")).toBe(true);
    expect(ingredientMatches("ripe bananas", "Organic bananas")).toBe(true);
    expect(ingredientMatches("chicken breasts", "Chicken")).toBe(true);
    expect(ingredientMatches("cheddar cheese", "Cheese")).toBe(true);
    expect(ingredientMatches("large eggs", "Eggs")).toBe(true);
  });

  it("doesn't match a different product with a shared word", () => {
    expect(ingredientMatches("coconut milk", "Milk")).toBe(false);
    expect(ingredientMatches("tomato sauce", "Tomatoes")).toBe(false);
    expect(ingredientMatches("peanut butter", "Butter")).toBe(false);
    expect(ingredientMatches("cream cheese", "Cheese")).toBe(false);
    expect(ingredientMatches("chicken broth", "Chicken breast")).toBe(false);
    expect(ingredientMatches("apple juice", "Gala apples")).toBe(false);
    expect(ingredientMatches("sweet potato", "Potatoes")).toBe(false);
  });

  it("doesn't match unrelated words or empty names", () => {
    expect(ingredientMatches("eggplant", "Eggs")).toBe(false);
    expect(ingredientMatches("onion", "Garlic")).toBe(false);
    expect(ingredientMatches("", "Milk")).toBe(false);
    expect(ingredientMatches("organic", "Milk")).toBe(false);
  });

  it("ignores noise words when comparing", () => {
    expect(ingredientTokens("2 cups fresh chopped spinach")).toEqual(["spinach"]);
    expect(ingredientMatches("fresh spinach", "Organic baby spinach 5 oz")).toBe(true);
  });
});
