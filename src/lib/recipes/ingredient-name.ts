// Inventory item names → simple ingredient names, and matching recipe
// ingredients against inventory items. Pure; tested in ingredient-name.test.ts.
//
// Inventory names can be specific ("Great Value 2% milk", "Organic bananas
// 3 lb bag"); recipe search wants plain ingredients ("milk", "banana"). And a
// recipe's "baby spinach" should count as the household's "Spinach", but its
// "coconut milk" must not count as "Milk".

const MAX_NAME = 40;

/** Store brands and labels that say nothing about the ingredient. */
const BRANDS = [
  "great value",
  "gv",
  "kirkland signature",
  "kirkland",
  "kroger",
  "simple truth",
  "private selection",
  "signature select",
  "good & gather",
  "good and gather",
  "market pantry",
  "o organics",
  "365",
  "whole foods market",
  "trader joe's",
  "trader joes",
  "member's mark",
  "members mark",
  "hy-vee",
  "aldi",
  "friendly farms",
  "happy farms",
  "nature's nectar",
  "lucerne",
  "essential everyday",
  "store brand",
];

/** Words that describe a purchase, not the ingredient. Dropped everywhere. */
const NOISE = new Set([
  "organic",
  "fresh",
  "freshly",
  "natural",
  "all",
  "premium",
  "select",
  "large",
  "medium",
  "small",
  "mini",
  "jumbo",
  "extra",
  "family",
  "size",
  "value",
  "bag",
  "bags",
  "pack",
  "packs",
  "pk",
  "box",
  "bunch",
  "bunches",
  "bottle",
  "can",
  "cans",
  "jar",
  "carton",
  "container",
  "tub",
  "loose",
  "ripe",
  "raw",
  "whole",
  "reduced",
  "fat",
  "low",
  "lowfat",
  "nonfat",
  "skim",
  "free",
  "boneless",
  "skinless",
  "chopped",
  "diced",
  "sliced",
  "minced",
  "shredded",
  "grated",
  "frozen",
  "cooked",
  "uncooked",
  "dried",
  "canned",
  "of",
  "and",
  "or",
  "the",
  "a",
  "to",
  "for",
  "with",
  "taste",
  "unsalted",
  "salted",
  "plain",
  "pure",
  // measures
  "cup",
  "cups",
  "tablespoon",
  "tablespoons",
  "tbsp",
  "teaspoon",
  "teaspoons",
  "tsp",
  "pinch",
  "handful",
  "piece",
  "pieces",
]);

/**
 * Words that turn an ingredient into a DIFFERENT one: "coconut milk" isn't
 * milk, "tomato sauce" isn't a tomato, "peanut butter" isn't butter. When one
 * name has extra words, matching is refused if any of them is here.
 */
const DIFFERENT_PRODUCT = new Set([
  // plant "milks" and similar
  "coconut",
  "almond",
  "oat",
  "soy",
  "rice",
  "cashew",
  "peanut",
  // forms that are products of their own
  "sauce",
  "paste",
  "juice",
  "powder",
  "broth",
  "stock",
  "soup",
  "oil",
  "extract",
  "syrup",
  "flour",
  "butter",
  "cream",
  "condensed",
  "evaporated",
  "chip",
  "puree",
  "seasoning",
  "vinegar",
  "jam",
  "jelly",
  "sweet",
  "pie",
  "cake",
  "bread",
  "crumb",
  "cracker",
  "ice",
  "dressing",
  "mix",
  "seed",
  "starch",
  "zest",
]);

/** Plural words that aren't plurals of something simpler. */
const KEEP_AS_IS = new Set([
  "hummus",
  "asparagus",
  "couscous",
  "molasses",
  "swiss",
  "brussels",
  "citrus",
  "lentils",
  "oats",
  "grits",
  "chickpeas",
  "greens",
  "noodles",
  "peas",
]);

/** "bananas" → "banana", "tomatoes" → "tomato", "berries" → "berry", "leaves" → "leaf". */
export function singular(word: string): string {
  if (word.length <= 3 || KEEP_AS_IS.has(word)) return word;
  if (/(ss|us|is)$/.test(word)) return word;
  if (word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.endsWith("ves")) return `${word.slice(0, -3)}f`;
  if (/(oes|ches|shes|xes|sses)$/.test(word)) return word.slice(0, -2);
  if (word.endsWith("s")) return word.slice(0, -1);
  return word;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const BRAND_RE = new RegExp(
  String.raw`(^|\s)(?:${BRANDS.map(escapeRegExp).join("|")})(?=\s|$)`,
  "g",
);

/** Lowercased words of a name, without sizes, percentages, counts, brands or punctuation. */
function words(name: string): string[] {
  const cleaned = ` ${name.toLowerCase()} `
    .replace(/[’`]/g, "'")
    .replace(BRAND_RE, " ")
    // sizes: "3 lb", "12oz", "1.5 l", "5-6oz", "18 ct", "2 x 500 g"
    .replace(
      /\b\d+(?:[.,-]\d+)?\s*(?:x\s*\d+\s*)?(?:oz|ounces?|lbs?|pounds?|g|grams?|kg|ml|l|liters?|litres?|gal|gallons?|qt|quarts?|pt|pints?|ct|count|pk|pack)\b/g,
      " ",
    )
    // percentages, then any other numbers ("2%", "4 avocados")
    .replace(/\d+(?:\.\d+)?\s*%/g, " ")
    .replace(/\b\d+(?:\.\d+)?\b/g, " ")
    // possessives, then everything that isn't a letter
    .replace(/'s\b/g, " ")
    .replace(/[^a-z\s]+/g, " ");
  return cleaned.split(/\s+/).filter(Boolean);
}

/**
 * For display: "Great Value 2% milk" → "milk", "Organic bananas 3 lb bag" →
 * "bananas" (brands, sizes and noise dropped, plurals kept).
 */
export function displayIngredientName(itemName: string): string {
  return words(itemName)
    .filter((w) => !NOISE.has(w))
    .join(" ")
    .slice(0, MAX_NAME)
    .trim();
}

/** The words that name the ingredient (noise dropped, singular). */
export function ingredientTokens(name: string): string[] {
  return words(name)
    .filter((w) => !NOISE.has(w))
    .map(singular);
}

/**
 * A simple ingredient name for recipe search: "Great Value 2% milk" → "milk",
 * "Organic bananas 3 lb bag" → "banana", "Baby spinach 5 oz" → "baby spinach".
 * Falls back to the cleaned words if everything was noise ("Fresh" → "fresh").
 * Only letters and spaces, at most 40 characters: nothing personal is sent.
 */
export function toIngredientName(itemName: string): string {
  const tokens = ingredientTokens(itemName);
  const fallback = words(itemName);
  const chosen = tokens.length > 0 ? tokens : fallback;
  return chosen.join(" ").slice(0, MAX_NAME).trim();
}

/**
 * Does a recipe ingredient ("baby spinach", "whole milk", "ripe bananas")
 * match an inventory item ("Spinach", "Great Value 2% milk", "Bananas")?
 * Token-based: the words of one must all be in the other, and any extra
 * words mustn't make it a different product ("coconut milk", "tomato sauce",
 * "peanut butter" don't match "milk", "tomato", "butter").
 */
export function ingredientMatches(recipeIngredient: string, itemName: string): boolean {
  const recipe = new Set(ingredientTokens(recipeIngredient));
  const item = new Set(ingredientTokens(itemName));
  if (recipe.size === 0 || item.size === 0) return false;

  const [small, large] = recipe.size <= item.size ? [recipe, item] : [item, recipe];
  for (const token of small) if (!large.has(token)) return false;
  for (const token of large) {
    if (!small.has(token) && DIFFERENT_PRODUCT.has(token)) return false;
  }
  return true;
}
