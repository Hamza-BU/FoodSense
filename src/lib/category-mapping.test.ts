import { describe, expect, it } from "vitest";

import { mapOffCategories } from "./category-mapping";

// Tag lists shaped like real Open Food Facts categories_tags (general → specific).
describe("mapOffCategories", () => {
  it("maps dairy, using the most specific tag", () => {
    expect(
      mapOffCategories(["en:dairies", "en:fermented-foods", "en:fermented-milk-products", "en:yogurts"]),
    ).toBe("dairy");
    expect(mapOffCategories(["en:dairies", "en:milks", "en:semi-skimmed-milks"])).toBe("dairy");
  });

  it("prefers cheese over dairy", () => {
    expect(
      mapOffCategories([
        "en:dairies",
        "en:fermented-foods",
        "en:fermented-milk-products",
        "en:cheeses",
        "en:french-cheeses",
        "en:camemberts",
      ]),
    ).toBe("cheese");
  });

  it("prefers frozen over the kind of food", () => {
    expect(
      mapOffCategories([
        "en:plant-based-foods-and-beverages",
        "en:plant-based-foods",
        "en:fruits-and-vegetables-based-foods",
        "en:vegetables-based-foods",
        "en:frozen-foods",
        "en:frozen-vegetables",
        "en:peas",
        "en:frozen-peas",
      ]),
    ).toBe("frozen-foods");
    expect(mapOffCategories(["en:desserts", "en:frozen-desserts", "en:ice-creams"])).toBe(
      "frozen-foods",
    );
  });

  it("prefers canned over the kind of food", () => {
    expect(
      mapOffCategories(["en:seafood", "en:fishes", "en:canned-foods", "en:canned-fishes", "en:canned-tunas"]),
    ).toBe("canned-jarred");
  });

  it("maps fresh produce, leafy greens, meat, seafood and eggs", () => {
    expect(
      mapOffCategories([
        "en:plant-based-foods-and-beverages",
        "en:plant-based-foods",
        "en:fruits-and-vegetables-based-foods",
        "en:vegetables-based-foods",
        "en:fresh-vegetables",
      ]),
    ).toBe("vegetables");
    expect(mapOffCategories(["en:plant-based-foods", "en:fruits", "en:fresh-fruits", "en:apples"])).toBe(
      "fruit",
    );
    expect(mapOffCategories(["en:vegetables-based-foods", "en:leaf-vegetables", "en:salads"])).toBe(
      "leafy-greens",
    );
    expect(mapOffCategories(["en:meats", "en:poultries", "en:chickens", "en:chicken-breasts"])).toBe(
      "meat-poultry",
    );
    expect(mapOffCategories(["en:seafood", "en:fishes", "en:salmons", "en:smoked-salmons"])).toBe(
      "seafood",
    );
    expect(mapOffCategories(["en:farming-products", "en:eggs", "en:chicken-eggs"])).toBe("eggs");
  });

  it("maps deli meats before meat", () => {
    expect(mapOffCategories(["en:meats", "en:prepared-meats", "en:hams", "en:white-hams"])).toBe(
      "deli-cooked-meat",
    );
  });

  it("maps drinks, snacks, condiments, bread and dry goods", () => {
    expect(
      mapOffCategories(["en:plant-based-foods-and-beverages", "en:beverages", "en:fruit-juices", "en:orange-juices"]),
    ).toBe("beverages");
    expect(mapOffCategories(["en:snacks", "en:salty-snacks", "en:crisps", "en:potato-crisps"])).toBe(
      "snacks",
    );
    expect(mapOffCategories(["en:snacks", "en:sweet-snacks", "en:cocoa-and-its-products", "en:chocolates", "en:milk-chocolates"])).toBe(
      "snacks",
    );
    expect(mapOffCategories(["en:spreads", "en:nut-butters", "en:peanut-butters"])).toBe(
      "condiments-sauces",
    );
    expect(mapOffCategories(["en:condiments", "en:sauces", "en:tomato-sauces"])).toBe(
      "condiments-sauces",
    );
    expect(mapOffCategories(["en:cereals-and-potatoes", "en:breads", "en:sliced-breads"])).toBe(
      "bread-bakery",
    );
    expect(mapOffCategories(["en:cereals-and-their-products", "en:pastas", "en:spaghetti"])).toBe(
      "dry-goods",
    );
  });

  it("keeps fruit yogurts in dairy and plant milks in beverages", () => {
    expect(mapOffCategories(["en:dairies", "en:yogurts", "en:fruit-yogurts"])).toBe("dairy");
    expect(
      mapOffCategories(["en:beverages", "en:plant-based-beverages", "en:milk-substitutes", "en:oat-milks"]),
    ).toBe("beverages");
  });

  it("skips meat substitutes instead of calling them meat", () => {
    expect(mapOffCategories(["en:plant-based-foods", "en:meat-analogues"])).toBeNull();
  });

  it("returns null when nothing matches", () => {
    expect(mapOffCategories(["en:plant-based-foods-and-beverages", "en:plant-based-foods"])).toBeNull();
    expect(mapOffCategories(["en:baby-foods"])).toBeNull();
    expect(mapOffCategories([])).toBeNull();
    expect(mapOffCategories(null)).toBeNull();
  });
});

describe("mapOffCategories: oils, baking, spices", () => {
  it("maps olive and sunflower oil to oils, never condiments", () => {
    expect(
      mapOffCategories([
        "en:plant-based-foods-and-beverages",
        "en:plant-based-foods",
        "en:fats",
        "en:vegetable-fats",
        "en:olive-tree-products",
        "en:vegetable-oils",
        "en:olive-oils",
        "en:extra-virgin-olive-oils",
      ]),
    ).toBe("oils-vinegars");
    expect(
      mapOffCategories(["en:plant-based-foods", "en:fats", "en:vegetable-oils", "en:sunflower-oils"]),
    ).toBe("oils-vinegars");
    // Even when OFF also files it under condiments.
    expect(mapOffCategories(["en:condiments", "en:vegetable-oils"])).toBe("oils-vinegars");
  });

  it("maps vinegar to oils & vinegars", () => {
    expect(mapOffCategories(["en:condiments", "en:vinegars", "en:balsamic-vinegars"])).toBe(
      "oils-vinegars",
    );
    expect(mapOffCategories(["en:condiments", "en:vinegars", "en:apple-cider-vinegars"])).toBe(
      "oils-vinegars",
    );
  });

  it("maps baking powder, flour, sugar and yeast to baking", () => {
    // The real tags (in OFF's order) of a baking powder scanned in testing:
    // the last, "most specific" tag says nothing, so the one before decides.
    expect(mapOffCategories(["en:baking-powder-or-raising-agent", "en:food-additives"])).toBe(
      "baking",
    );
    expect(mapOffCategories(["en:leavening-agents", "en:baking-powders"])).toBe("baking");
    expect(
      mapOffCategories(["en:plant-based-foods", "en:cereals-and-potatoes", "en:cereals-and-their-products", "en:flours", "en:wheat-flours"]),
    ).toBe("baking");
    expect(mapOffCategories(["en:sweeteners", "en:sugars", "en:brown-sugars"])).toBe("baking");
    expect(mapOffCategories(["en:baking-decorations", "en:sprinkles"])).toBe("baking");
  });

  it("maps cinnamon, salt, pepper, dried herbs and stock cubes to spices", () => {
    expect(
      mapOffCategories([
        "en:plant-based-foods-and-beverages",
        "en:plant-based-foods",
        "en:condiments",
        "en:spices",
        "en:cinnamon",
        "en:ground-cinnamon",
      ]),
    ).toBe("spices-herbs");
    expect(mapOffCategories(["en:condiments", "en:salts", "en:sea-salts"])).toBe("spices-herbs");
    expect(mapOffCategories(["en:condiments", "en:spices", "en:black-peppers"])).toBe(
      "spices-herbs",
    );
    expect(mapOffCategories(["en:condiments", "en:herbs", "en:dried-herbs"])).toBe("spices-herbs");
    expect(mapOffCategories(["en:meals", "en:soups", "en:stock-cubes"])).toBe("spices-herbs");
  });

  it("keeps fresh herbs with leafy greens and sweet peppers with vegetables", () => {
    expect(mapOffCategories(["en:vegetables", "en:fresh-herbs"])).toBe("leafy-greens");
    expect(mapOffCategories(["en:vegetables", "en:sweet-peppers"])).toBe("vegetables");
  });

  it("still maps ketchup and mayonnaise to condiments", () => {
    expect(mapOffCategories(["en:condiments", "en:sauces", "en:tomato-sauces", "en:ketchup"])).toBe(
      "condiments-sauces",
    );
    expect(mapOffCategories(["en:condiments", "en:sauces", "en:mayonnaises"])).toBe(
      "condiments-sauces",
    );
  });

  it("returns null for tags it doesn't know, rather than guessing", () => {
    expect(mapOffCategories(["en:food-additives"])).toBeNull();
    expect(mapOffCategories(["en:pet-foods", "en:cat-foods"])).toBeNull();
    expect(mapOffCategories(["fr:produits-inconnus"])).toBeNull();
  });
});
