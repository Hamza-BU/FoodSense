// Maps Open Food Facts categories_tags to our category slugs. Pure;
// unit-tested in category-mapping.test.ts.
//
// OFF lists a product's categories from general to specific, e.g. a yogurt:
//   ["en:dairies", "en:fermented-foods", "en:fermented-milk-products", "en:yogurts"]
// so we check the tags from the END (most specific) first, and return the
// first match. Within one tag, the rules below are tried in order, so put the
// more specific meaning first ("frozen-vegetables" → frozen foods, not
// vegetables; "fruit-yogurts" → dairy, not fruit).

type Slug =
  | "fruit"
  | "vegetables"
  | "leafy-greens"
  | "dairy"
  | "cheese"
  | "eggs"
  | "meat-poultry"
  | "seafood"
  | "deli-cooked-meat"
  | "bread-bakery"
  | "frozen-foods"
  | "canned-jarred"
  | "dry-goods"
  | "condiments-sauces"
  | "beverages"
  | "snacks"
  | "oils-vinegars"
  | "baking"
  | "spices-herbs";

// Tags too broad to say anything (they'd match "beverages" or "vegetables").
const IGNORED = new Set([
  "plant-based-foods-and-beverages",
  "plant-based-foods",
  "fruits-and-vegetables-based-foods",
  "foods",
  "groceries",
  "meals",
  "products",
  "farming-products",
  "organic-products",
]);

// Meat and fish substitutes ("en:meat-analogues", "en:vegan-fish-substitutes")
// aren't meat or fish: skip those tags and let a more general one decide.
// (Milk substitutes map to beverages below, before dairy.)
const SUBSTITUTE = /(meat|fish|chicken|seafood)s?-(analogues|substitutes|alternatives)/;

const w = (words: string) => new RegExp(`(^|-)(${words})(-|$)`);

const RULES: [RegExp, Slug][] = [
  [w("frozen|frozen-foods|ice-creams?|sorbets?"), "frozen-foods"],
  [w("canned|tinned|canned-foods"), "canned-jarred"],
  [w("cheeses?|cheese"), "cheese"],
  [/^(eggs|chicken-eggs|free-range-eggs|free-range-chicken-eggs|organic-eggs|barn-eggs|cage-free-eggs|caged-chicken-eggs)$/, "eggs"],
  [
    w("hams?|salamis?|sausages?|bacon|chorizo|pates?|cold-cuts|prepared-meats|cooked-meats|deli-meats|charcuteries?"),
    "deli-cooked-meat",
  ],
  [
    w("fishes|fish|seafood|salmons?|tunas?|shrimps?|prawns?|crustaceans|molluscs|cod|mackerels?|sardines?"),
    "seafood",
  ],
  [
    w("meats?|poultries|poultry|chickens?|turkeys?|beef|pork|lamb|veal|ducks?|minced-meats?|steaks?"),
    "meat-poultry",
  ],
  [
    w("beverages|drinks|juices|fruit-juices|waters|sodas|teas|coffees|beers|wines|milk-substitutes|plant-based-milks|almond-milks|oat-milks|soy-milks"),
    "beverages",
  ],
  // Oils and vinegars before anything else that could claim them (they used to
  // fall into condiments). Matches every "*-oils" / "*-vinegars" tag:
  // en:olive-oils, en:extra-virgin-olive-oils, en:sunflower-oils, en:balsamic-vinegars…
  [w("oils|vinegars|vinegar|cooking-sprays"), "oils-vinegars"],
  [
    w(
      "flours|wheat-flours|baking-powders?|leavening-agents|raising-agents|baking-sodas?|" +
        "bicarbonates-of-soda|sodium-bicarbonates?|yeasts|dry-yeasts|baker-s-yeasts|" +
        "cocoa-powders?|baking-decorations|sprinkles|baking-mixes|cake-mixes|pancake-mixes|" +
        "muffin-mixes|bread-mixes|sugars|white-sugars|brown-sugars|cane-sugars|icing-sugars|" +
        "powdered-sugars|vanilla-extracts|vanilla-sugars|baking-chocolates?|chocolate-chips|" +
        "starches|corn-starches|gelatins?",
    ),
    "baking",
  ],
  // Fresh herbs are greens; every other herb tag is dried (spices below).
  [w("fresh-herbs"), "leafy-greens"],
  [
    w(
      "spices|ground-spices|spice-mixes|seasonings|seasoning-mixes|salts|sea-salts|" +
        "table-salts|pepper|peppercorns|black-peppers|white-peppers|cinnamons?|paprikas?|" +
        "cumins?|turmerics?|curry-powders?|chili-powders?|chilli-powders?|nutmegs?|" +
        "ginger-powders?|garlic-powders?|onion-powders?|cloves|cardamoms?|herbs|dried-herbs|" +
        "aromatic-herbs|herbes-de-provence|oreganos?|thymes?|bay-leaves|stocks|stock-cubes|" +
        "bouillon-cubes|bouillons|broth-cubes|dehydrated-broths|soup-cubes",
    ),
    "spices-herbs",
  ],
  [
    w("chocolates?|chips|crisps|biscuits|cookies|candies|confectioneries|snacks|crackers|cereal-bars|nuts|seeds|dried-fruits"),
    "snacks",
  ],
  [
    w("sauces|ketchup|ketchups|mayonnaises|mustards|dressings|salad-dressings|condiments|spreads|nut-butters|peanut-butters|jams|marmalades|honeys"),
    "condiments-sauces",
  ],
  [
    w("dairies|dairy|milks|yogurts|yoghurts|creams|butters|kefirs|fermented-milk-products|fromages-frais|dairy-desserts"),
    "dairy",
  ],
  [w("salads|lettuces?|spinach|kales?|rockets?|arugula|leaf-vegetables|leafy-vegetables"), "leafy-greens"],
  [
    w("breads|bread|bakery|baguettes?|buns|rolls|croissants|bagels|tortillas|wraps|pastries|cakes|brioches|viennoiseries"),
    "bread-bakery",
  ],
  [
    w("pastas|pasta|rices|rice|cereals|breakfast-cereals|grains|oats|oat-flakes|lentils|legumes|dried-legumes|noodles|couscous|quinoa"),
    "dry-goods",
  ],
  [
    w("fruits|fresh-fruits|apples|bananas|berries|strawberries|blueberries|oranges|citrus|grapes|pears|peaches|mangoes|melons|kiwis|plums|cherries|lemons"),
    "fruit",
  ],
  [
    w("vegetables|fresh-vegetables|potatoes|tomatoes|carrots|onions|peppers|cucumbers|courgettes|zucchinis|broccoli|cauliflowers|mushrooms|leeks|cabbages"),
    "vegetables",
  ],
];

/** Our category slug for an OFF product's categories_tags, or null if nothing matches. */
export function mapOffCategories(tags: readonly string[] | null | undefined): Slug | null {
  if (!tags) return null;
  for (let i = tags.length - 1; i >= 0; i--) {
    // "en:fresh-vegetables" → "fresh-vegetables"
    const tag = tags[i].toLowerCase().replace(/^[a-z]{2,3}:/, "");
    if (IGNORED.has(tag) || SUBSTITUTE.test(tag)) continue;
    for (const [pattern, slug] of RULES) {
      if (pattern.test(tag)) return slug;
    }
  }
  return null;
}
