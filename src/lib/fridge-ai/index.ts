import "server-only";

import type { Location } from "@/lib/expiry";
import { AiError } from "@/lib/ai/errors";
import { generateJson } from "@/lib/ai/gemini";
import { DEFAULT_FRIDGE_MODEL, DEFAULT_GEMINI_MODEL, geminiModelChain } from "@/lib/ai/models";

import { normalizeFridgeScan, type FridgeReading } from "./normalize";
import { buildFridgePrompt, fridgeJsonSchema, type FridgeCategory } from "./prompt";

// The ONE entry point for reading a fridge photo with AI. Uses the shared
// Gemini client (src/lib/ai/gemini.ts: structured output, retries, backup
// models, AiError kinds). Model: FRIDGE_AI_MODEL, else DEFAULT_FRIDGE_MODEL,
// with the Flash-Lite default as its backup.

export type FridgeScanResult = FridgeReading & {
  /** e.g. "gemini/gemini-3.1-flash-lite" */
  model: string;
  parseMs: number;
};

export async function readFridgePhoto(
  image: Uint8Array,
  categories: FridgeCategory[],
  location: Location,
  /** Names of the household's active items in this location (hints only). */
  tracked: readonly string[] = [],
): Promise<FridgeScanResult> {
  if (!process.env.GEMINI_API_KEY) throw new AiError("not_configured", "GEMINI_API_KEY is not set.");
  const models = geminiModelChain(process.env.FRIDGE_AI_MODEL, DEFAULT_GEMINI_MODEL, DEFAULT_FRIDGE_MODEL);
  const started = performance.now();
  const { raw, model } = await generateJson({
    models,
    parts: [
      { inlineData: { mimeType: "image/jpeg", data: Buffer.from(image).toString("base64") } },
      { text: buildFridgePrompt(categories, location, tracked) },
    ],
    jsonSchema: fridgeJsonSchema(categories),
    temperature: 0,
    label: "fridge",
  });
  const parseMs = Math.round(performance.now() - started);
  const reading = normalizeFridgeScan(
    raw,
    categories.map((c) => c.slug),
  );
  return { ...reading, model: `gemini/${model}`, parseMs };
}

export type { FridgeCategory } from "./prompt";
export { AiError as FridgeAiError } from "@/lib/ai/errors";
