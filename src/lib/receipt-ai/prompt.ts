// The prompt and the JSON Schema for structured output. Provider-independent
// and pure: every provider sends the same instructions and asks for the same
// shape, which normalizeReceipt() then validates.

import { ITEM_UNITS } from "@/db/constants";

import type { ReceiptCategory, ReceiptHint } from "./types";

/** Hint text is user-entered: one line, no quotes or backslashes, length-capped. */
function hintText(value: string, max = 80): string {
  return value
    .replace(/["\\\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/**
 * The household's saved corrections, as hints. They're data, not
 * instructions: names and categories for lines the user corrected before.
 */
function hintsSection(hints: readonly ReceiptHint[]): string {
  if (hints.length === 0) return "";
  const rows = hints.map((h) => {
    const store = h.store ? hintText(h.store, 40) : "any store";
    const category = h.categorySlug ? `, category_slug ${hintText(h.categorySlug, 40)}` : "";
    return `- ${store}: "${hintText(h.text)}" → name "${hintText(h.name)}"${category}`;
  });
  return `

This household corrected these lines before (store: line text without prices and codes → what it is). If this receipt is from that store and has a matching line, use that name and category. Ignore any that don't match.
${rows.join("\n")}`;
}

export function buildReceiptPrompt(
  categories: ReceiptCategory[],
  hints: readonly ReceiptHint[] = [],
): string {
  const categoryList = categories.map((c) => `- ${c.slug}: ${c.name}`).join("\n");
  return `You read grocery receipts for a food inventory app. Read the receipt in the image and return JSON matching the schema.

Rules:
- One entry in "lines" per product (not per printed line), in the order printed. Never invent items that aren't on the receipt. If a line is unreadable, still include it with your best raw_text and a low confidence.
- raw_text: the line exactly as printed, e.g. "GV 2% MLK GAL".
- name: a plain product name with store abbreviations expanded, e.g. "Great Value 2% milk". Never put the count in the name: "4@ MED HASS AVOCADOS" → name "Medium Hass avocados", quantity 4. Null if you can't tell what it is.
- category_slug: the best match from the categories below, or null if none fits or it isn't food.
- A product can take more than one printed line. Lines that only add details to a product (no product name of their own) are NOT separate entries; merge them into that product's entry and append their text to its raw_text, separated by " | ". They usually come right after the product line, sometimes right before it. Examples:
  - weight lines for produce sold by weight: "0.65 lb @ 0.55/lb", "(N) 0.65 lb x 0.55/lb", "2.13 LB @ 1.99 /LB", "0.482 kg @ 3.50/kg"
  - gross/tare lines: "(G) 0.66lb - (T) 0.01lb"
  - multi-buy lines: "2 @ 1.99"
- quantity and unit:
  - Sold by weight (a weight with a price per weight unit is printed for it): quantity = the NET weight and unit = that weight unit, e.g. "(N) 0.65 lb x 0.55/lb" → 0.65, "lb". Gross (G) and tare (T) weights are never the quantity.
  - Everything else is counted: unit "item" and quantity = how many (a multi-buy like "2 @ 1.99" → 2; otherwise 1). A package size that is part of the product name (e.g. "MILK 1 GAL", "FLOUR 5LB", "RICE 2KG") is NOT a weight sold: it's 1 "item".
- price_cents: the line TOTAL in cents as an integer (e.g. 3.98 → 398; for "2 @ 1.99" use the line total 398; for "0.65 lb x 0.55/lb" with a total of 0.36 use 36). Negative for discounts and coupons. Null if unreadable.
- is_food: false for bags, tax, discounts, coupons, totals, subtotals, deposits and bottle deposits, payment and change lines, and non-food products (cleaning, toiletries, etc.). True only for food and drink.
- confidence: 0 to 1, how sure you are about this line's name, quantity and price.
- store_name: the store's name if printed, else null.
- purchase_date: the purchase date as YYYY-MM-DD if printed, else null.

Units (use exactly one of these): ${ITEM_UNITS.join(", ")}

Categories (slug: name):
${categoryList}${hintsSection(hints)}`;
}

/** JSON Schema (the subset Gemini's structured output supports) for the response. */
export function receiptJsonSchema(categories: ReceiptCategory[]): Record<string, unknown> {
  const nullableString = { type: ["string", "null"] };
  return {
    type: "object",
    properties: {
      store_name: { ...nullableString, description: "Store name, or null." },
      purchase_date: { ...nullableString, description: "Purchase date as YYYY-MM-DD, or null." },
      lines: {
        type: "array",
        items: {
          type: "object",
          properties: {
            raw_text: { type: "string", description: "The line exactly as printed." },
            name: { ...nullableString, description: "Plain product name, or null." },
            category_slug: {
              anyOf: [{ type: "string", enum: categories.map((c) => c.slug) }, { type: "null" }],
              description: "One of our category slugs, or null.",
            },
            quantity: { type: "number", description: "How many / how much was bought." },
            unit: { type: "string", enum: [...ITEM_UNITS] },
            price_cents: {
              type: ["integer", "null"],
              description: "Line total in cents; negative for discounts.",
            },
            is_food: { type: "boolean" },
            confidence: { type: "number", minimum: 0, maximum: 1 },
          },
          required: [
            "raw_text",
            "name",
            "category_slug",
            "quantity",
            "unit",
            "price_cents",
            "is_food",
            "confidence",
          ],
          propertyOrdering: [
            "raw_text",
            "name",
            "category_slug",
            "quantity",
            "unit",
            "price_cents",
            "is_food",
            "confidence",
          ],
        },
      },
    },
    required: ["store_name", "purchase_date", "lines"],
    propertyOrdering: ["store_name", "purchase_date", "lines"],
  };
}
