import "server-only";

import { ApiError, GoogleGenAI } from "@google/genai";

import { ReceiptAiError, type ReceiptParser } from "./types";

// Google Gemini provider (official @google/genai SDK). Sends the photo inline
// (base64) with our prompt, and asks for JSON matching our schema
// (structured output via responseJsonSchema).

/**
 * Stable Flash-Lite model with image input on the free tier. Measured on a
 * real 8-line receipt (Dec 2026, free tier): gemini-3.1-flash-lite ~5 s;
 * gemini-3.6-flash ~11 s; gemini-3.5-flash ~41 s; gemini-3.5-flash-lite 64–81 s
 * (over our timeout), so the newer lite model is NOT the faster one here.
 */
export const DEFAULT_GEMINI_RECEIPT_MODEL = "gemini-3.1-flash-lite";

const TIMEOUT_MS = 60_000;
/** Used when a 429 doesn't say how long to wait. */
const DEFAULT_RETRY_AFTER_MS = 30_000;

export function createGeminiParser(): ReceiptParser {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new ReceiptAiError("not_configured", "GEMINI_API_KEY is not set.");
  }
  const model = process.env.GEMINI_RECEIPT_MODEL?.trim() || DEFAULT_GEMINI_RECEIPT_MODEL;
  const ai = new GoogleGenAI({ apiKey, httpOptions: { timeout: TIMEOUT_MS } });

  return {
    provider: "gemini",
    model,
    async readReceipt({ image, mimeType, prompt, jsonSchema }) {
      let responseText: string | undefined;
      try {
        const response = await ai.models.generateContent({
          model,
          contents: [
            {
              role: "user",
              parts: [
                { inlineData: { mimeType, data: Buffer.from(image).toString("base64") } },
                { text: prompt },
              ],
            },
          ],
          config: {
            responseMimeType: "application/json",
            responseJsonSchema: jsonSchema,
            temperature: 0,
            // No thinkingConfig: the default model doesn't think, and setting a
            // level isn't supported by every model (GEMINI_RECEIPT_MODEL may change).
          },
        });
        responseText = response.text;
      } catch (error) {
        throw toReceiptAiError(error);
      }

      if (!responseText) {
        throw new ReceiptAiError("bad_response", "Gemini returned no text.");
      }
      try {
        return JSON.parse(responseText) as unknown;
      } catch (error) {
        throw new ReceiptAiError("bad_response", "Gemini returned invalid JSON.", { cause: error });
      }
    },
  };
}

/** Maps SDK/network errors to our kinds. Messages stay generic (no keys, no bodies). */
function toReceiptAiError(error: unknown): ReceiptAiError {
  if (error instanceof ApiError) {
    const status = error.status;
    if (status === 429) {
      return new ReceiptAiError("rate_limited", "Gemini rate limit (429).", {
        retryAfterMs: retryDelayMs(error.message) ?? DEFAULT_RETRY_AFTER_MS,
      });
    }
    if (status === 401 || status === 403) {
      return new ReceiptAiError("not_configured", `Gemini refused the API key (${status}).`);
    }
    if (status >= 500) {
      return new ReceiptAiError("unavailable", `Gemini server error (${status}).`);
    }
    // 400 (e.g. bad image or schema), 404 (unknown model id), …
    return new ReceiptAiError("rejected", `Gemini rejected the request (${status}).`);
  }
  // Timeouts and network errors.
  return new ReceiptAiError("unavailable", "Couldn't reach Gemini.");
}

/** Gemini's 429 body includes RetryInfo, e.g. "retryDelay": "23s". */
function retryDelayMs(message: string): number | null {
  const match = /"?retryDelay"?\s*:\s*"(\d+(?:\.\d+)?)s"/.exec(message);
  if (!match) return null;
  const ms = Math.ceil(Number(match[1]) * 1000);
  return Number.isFinite(ms) && ms > 0 ? Math.min(ms, 5 * 60_000) : null;
}
