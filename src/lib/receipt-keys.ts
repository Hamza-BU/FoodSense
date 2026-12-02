// Stable keys for matching receipt lines across receipts, so a correction the
// user made once (receipt_corrections) is found again next time. Pure;
// tested in receipt-keys.test.ts.
//
// The same product prints slightly differently from one receipt to the next:
// another price, a tax flag ("F", "N"), an item code, a multi-buy prefix, or
// extra spaces. The keys keep only the words that name the product:
//   "GV 2% MLK GAL  3.48"            → "GV 2% MLK GAL"
//   "GV 2% MLK GAL 3.48 F"           → "GV 2% MLK GAL"
//   "262747 Bananas LRW 0.36 FB"     → "BANANAS LRW"
//   "2 @ 1.99 YOGURT 3.98"           → "YOGURT"

const MAX_KEY = 120;

/** Words dropped from store names: they vary between receipts of one store. */
const STORE_NOISE = new Set([
  "INC",
  "LLC",
  "LTD",
  "CO",
  "CORP",
  "THE",
  "STORE",
  "STORES",
  "SUPERCENTER",
  "SUPERCENTRE",
  "SUPERMARKET",
  "SUPERMARKETS",
  "NEIGHBORHOOD",
  "MARKET",
]);

/**
 * "Walmart Supercenter #1234" → "WALMART", "Trader Joe's" → "TRADER JOES".
 * Empty string when there's no store name (corrections then match any store).
 */
export function normalizeStoreKey(storeName: string | null | undefined): string {
  if (!storeName) return "";
  const words = storeName
    .toUpperCase()
    .replace(/['’`]/g, "") // JOE'S → JOES
    .replace(/#\s*\d+/g, " ") // store numbers
    .replace(/[^A-Z0-9&]+/g, " ")
    .split(" ")
    .filter((word) => word && !/^\d+$/.test(word) && !STORE_NOISE.has(word));
  return words.join(" ").slice(0, MAX_KEY);
}

// A price: "3.48", "$3.48", "3,48", "1.00-" (discount), "-1.00".
const PRICE = String.raw`-?\$?\d+[.,]\d{2}-?`;
// Unit words that are left behind once weights are taken out.
const UNIT_WORDS = /\b(?:LBS?|KG|G|OZ|EA|EACH|NET|WT|X)\b/g;

/** One printed line (no " | "), normalized. May be empty. */
function normalizeSegment(text: string): string {
  let s = ` ${text.toUpperCase()} `;
  // Weight details: "0.65 LB @ 0.55/LB", "(N) 0.65 LB X 0.55/LB", "(G) … (T) …".
  s = s.replace(/\(\s*[NGT]\s*\)/g, " ");
  s = s.replace(/\d+(?:[.,]\d+)?\s*(?:LBS?|KG|G|OZ)\s*(?:@|X|×)\s*\$?\d+(?:[.,]\d+)?\s*\/\s*(?:LBS?|KG|G|OZ)\b/g, " ");
  // Multi-buy: "2 @ 1.99", "2 @", "3 X 0.99", "2 FOR 5.00".
  s = s.replace(new RegExp(String.raw`\s\d+\s*(?:@|X|×|FOR)\s*(?:${PRICE}|\$?\d+)?(?=\s)`, "g"), " ");
  s = s.replace(/\s@\s*\$?\d+(?:[.,]\d+)?/g, " ");
  // Prices, and the tax/flag codes that follow the last one ("3.48 F", "0.36 FB").
  s = s.replace(new RegExp(String.raw`\s${PRICE}(?:\s+[A-Z*]{1,2})*\s*$`), " ");
  s = s.replace(new RegExp(String.raw`\s${PRICE}(?=\s)`, "g"), " ");
  // Punctuation (keeping % and &, which are part of names like "2%" and "M&M").
  s = s.replace(/[^A-Z0-9%& ]+/g, " ").replace(/\s+/g, " ").trim();
  // Item codes: a leading or trailing number of 4+ digits ("262747 BANANAS", "SPINACH 4011").
  s = s.replace(/^\d{4,}\s+/, "").replace(/\s+\d{4,}$/, "");
  return s;
}

/** True if a normalized segment names something (not just units and numbers). */
function namesSomething(segment: string): boolean {
  return /[A-Z]{2,}/.test(segment.replace(UNIT_WORDS, " "));
}

/**
 * The key for a printed line. Lines merged by the parser are joined with
 * " | " (product + its weight lines); the key is the first part that names
 * something, so the weight details (which change every time) never matter.
 */
export function normalizeRawKey(rawText: string): string {
  const segments = rawText.split("|").map(normalizeSegment).filter(Boolean);
  const named = segments.find(namesSomething) ?? segments[0] ?? "";
  return named.slice(0, MAX_KEY);
}
