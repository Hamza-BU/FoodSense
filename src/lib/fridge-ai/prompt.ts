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

/** At most this many tracked names go in the prompt. */
export const MAX_TRACKED_HINTS = 40;

/** User-entered text in the prompt: no quotes, backslashes or newlines; capped. */
function hintText(value: string, max = 60): string {
  return value
    .replace(/["\\\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/**
 * The names the household already tracks here, so a match uses the same
 * name. They're data, not instructions, and never evidence that an item is
 * in the photo.
 */
function trackedSection(tracked: readonly string[]): string {
  const names = [...new Set(tracked.map((n) => hintText(n)).filter(Boolean))].slice(0, MAX_TRACKED_HINTS);
  if (names.length === 0) return "";
  return `

The household already tracks these items here. If you SEE one of them in the photo, use exactly that name. Do not list any of them unless it is actually visible: this list says nothing about what is in the photo.
${names.map((n) => `- "${n}"`).join("\n")}`;
}

export function buildFridgePrompt(
  categories: FridgeCategory[],
  location: Location,
  tracked: readonly string[] = [],
): string {
  const categoryList = categories.map((c) => `- ${c.slug}: ${c.name}`).join("\n");
  return `You help a food inventory app. The photo shows ${PLACE[location]}. List each distinct FOOD or DRINK item you can actually see, and return JSON matching the schema.

How to look:
- Scan the WHOLE photo systematically: every shelf from top to bottom, left to right, then drawers, door shelves and the edges of the frame. Include items that are partly hidden or at the back when you can still tell what they are.
- Use every clue: shape, colour, packaging type, and any readable label text (e.g. a carton reading "orange juice" is "Orange juice"). Clear containers: name what's inside.

Rules:
- Only list food and drink you can see in the photo. Never guess at fully hidden items and never invent items. Leave out anything you can't identify.
- Ignore non-food (empty containers, cleaning products, medicine), and ignore brand slogans: describe the food itself.
- name: a short name a person would type, specific enough to tell it apart, e.g. "Milk", "Greek yogurt", "Orange juice" (not just "Juice"), "Baby spinach", "Cheddar", "Eggs", "Leftover pasta". No brand names, no sizes.
- category_slug: the best match from the categories below, or null if none fits.
- count: how many of that item you can see, if it's clear: count separate pieces and packs (4 apples, 3 yogurt pots, 2 bottles; a closed egg carton → null unless you can see the eggs). Null if you can't tell (a bag, a heap).
- One entry per kind of food: several of the same thing are ONE entry with a count.
- confidence: 0 to 1, how sure you are that this item is there and is what you named it. Use below 0.5 when you can see something but aren't sure what it is.
- image_quality: "too_dark" if the photo is too dark to see the food, "blurry" if it's too blurred, "no_food_visible" if there is no food in it, otherwise "ok". If you can still name items, use "ok".

Categories (slug: name):
${categoryList}${trackedSection(tracked)}`;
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
