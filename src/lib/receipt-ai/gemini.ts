import "server-only";

import { AiError } from "@/lib/ai/errors";
import { generateJson } from "@/lib/ai/gemini";
import { geminiModelChain } from "@/lib/ai/models";

import type { ReceiptParser } from "./types";

// Google Gemini receipt provider. Sends the photo inline (base64) with our
// prompt and asks for JSON matching our schema. The client, retries, backup
// models and error kinds are shared (src/lib/ai/gemini.ts).

export function createGeminiParser(): ReceiptParser {
  if (!process.env.GEMINI_API_KEY) {
    throw new AiError("not_configured", "GEMINI_API_KEY is not set.");
  }
  const models = geminiModelChain(
    process.env.GEMINI_RECEIPT_MODEL,
    process.env.GEMINI_RECEIPT_FALLBACK_MODELS || undefined,
  );

  return {
    provider: "gemini",
    model: models[0],
    async readReceipt({ image, mimeType, prompt, jsonSchema }) {
      return generateJson({
        models,
        parts: [
          { inlineData: { mimeType, data: Buffer.from(image).toString("base64") } },
          { text: prompt },
        ],
        jsonSchema,
        temperature: 0,
        label: "receipt",
      });
    },
  };
}
