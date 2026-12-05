// The prompt and JSON Schema for reading a fridge photo. Pure: the
// normalizer (normalize.ts) validates whatever comes back.

import type { Location } from "@/lib/expiry";

/** One of our categories, as the model sees it. */
export type FridgeCategory = { slug: string; name: string };

export const IMAGE_QUALITIES = ["ok", "too_dark", "blurry", "no_food_visible"] as const;
export type ImageQuality = (typeof IMAGE_QUALITIES)[number];

const PLACE: Record<Location, string> = {
  fridge: "a fridge shelf",
  freezer: "a freezer drawer or shelf",
  pantry: "a pantry or cupboard shelf",
};

export function buildFridgePrompt(categories: FridgeCategory[], location: Location): string {
  const categoryList = categories.map((c) => `- ${c.slug}: ${c.name}`).join("\n");
  return `You help a food inventory app. The photo shows ${PLACE[location]}. List each distinct FOOD or DRINK item you can actually see, and return JSON matching the schema.

Rules:
- Only list food and drink you can clearly see in the photo. Never guess at hidden items and never invent items. Leave out anything you can't identify.
- Ignore non-food (containers on their own, cleaning products, medicine), and ignore brand slogans or text on packs: describe the food itself.
- name: a short, generic name a person would type, e.g. "Milk", "Greek yogurt", "Spinach", "Cheddar", "Eggs", "Leftover pasta". No brand names, no sizes.
- category_slug: the best match from the categories below, or null if none fits.
- count: how many of that item you can see, if it's clear (e.g. 3 yogurt pots, 6 eggs in a carton → 6). Null if you can't tell (loose food, a bag, a heap).
- One entry per kind of food: several of the same thing are ONE entry with a count.
- confidence: 0 to 1, how sure you are that this item is there and is what you named it.
- image_quality: "too_dark" if the photo is too dark to see the food, "blurry" if it's too blurred, "no_food_visible" if there is no food in it, otherwise "ok". If you can still name items, use "ok".

Categories (slug: name):
${categoryList}`;
}

/** JSON Schema (the subset Gemini's structured output supports). */
export function fridgeJsonSchema(categories: FridgeCategory[]): Record<string, unknown> {
  return {
    type: "object",
    properties: {
      image_quality: { type: "string", enum: [...IMAGE_QUALITIES] },
      items: {
        type: "array",
        items: {
          type: "object",
          properties: {
            name: { type: "string", description: "Short generic food name." },
            category_slug: {
              anyOf: [{ type: "string", enum: categories.map((c) => c.slug) }, { type: "null" }],
            },
            count: { type: ["integer", "null"], description: "How many, if clear." },
            confidence: { type: "number", minimum: 0, maximum: 1 },
          },
          required: ["name", "category_slug", "count", "confidence"],
          propertyOrdering: ["name", "category_slug", "count", "confidence"],
        },
      },
    },
    required: ["image_quality", "items"],
    propertyOrdering: ["image_quality", "items"],
  };
}
