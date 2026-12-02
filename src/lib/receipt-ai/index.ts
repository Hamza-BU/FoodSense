import "server-only";

import { createGeminiParser } from "./gemini";
import { normalizeReceipt } from "./normalize";
import { buildReceiptPrompt, receiptJsonSchema } from "./prompt";
import { ReceiptAiError, type ParsedReceipt, type ReceiptCategory, type ReceiptParser } from "./types";

// The ONE entry point for reading a receipt with AI. Callers never touch a
// provider SDK directly.
//
// To add a provider (e.g. Anthropic Claude):
//   1. Add `claude.ts` exporting `createClaudeParser(): ReceiptParser` (send
//      the image + buildReceiptPrompt() + receiptJsonSchema(), map its errors
//      to ReceiptAiError kinds, return the raw JSON).
//   2. Register it in PROVIDERS below.
//   3. Set RECEIPT_AI_PROVIDER=claude (plus its own key env vars).
// The prompt, schema and normalizeReceipt() are shared, so the output is the
// same whichever provider read it.

const PROVIDERS: Record<string, () => ReceiptParser> = {
  gemini: createGeminiParser,
};

function getParser(): ReceiptParser {
  const name = process.env.RECEIPT_AI_PROVIDER?.trim().toLowerCase() || "gemini";
  const create = PROVIDERS[name];
  if (!create) {
    throw new ReceiptAiError("not_configured", `Unknown RECEIPT_AI_PROVIDER "${name}".`);
  }
  return create();
}

export type ReceiptParseResult = {
  receipt: ParsedReceipt;
  /** e.g. "gemini/gemini-3.5-flash-lite" */
  model: string;
  /** Time spent in the AI call, in ms. */
  parseMs: number;
};

/** Reads a receipt photo (JPEG bytes) into validated, normalized lines. */
export async function parseReceiptImage(
  image: Uint8Array,
  categories: ReceiptCategory[],
): Promise<ReceiptParseResult> {
  const parser = getParser();
  const started = performance.now();
  const raw = await parser.readReceipt({
    image,
    mimeType: "image/jpeg",
    prompt: buildReceiptPrompt(categories),
    jsonSchema: receiptJsonSchema(categories),
  });
  const parseMs = Math.round(performance.now() - started);
  return {
    receipt: normalizeReceipt(
      raw,
      categories.map((c) => c.slug),
    ),
    model: `${parser.provider}/${parser.model}`,
    parseMs,
  };
}

export { ReceiptAiError } from "./types";
export type { ParsedReceipt, ParsedReceiptLine, ReceiptCategory } from "./types";
