import "server-only";

import { ApiError, GoogleGenAI } from "@google/genai";

import { readWithHedge } from "./hedge";
import { geminiModelChain } from "./models";
import { ReceiptAiError, type ReceiptParser } from "./types";

// Google Gemini provider (official @google/genai SDK). Sends the photo inline
// (base64) with our prompt, and asks for JSON matching our schema
// (structured output via responseJsonSchema).

/**
 * Per call. A normal read takes 4–15 s; Gemini sometimes hangs ~45 s and then
 * answers 504, so give up sooner and retry or let the backup win.
 */
const TIMEOUT_MS = 25_000;
/** Start the backup model too if the main one hasn't answered by then. */
const HEDGE_AFTER_MS = 12_000;
/** Used when a 429 doesn't say how long to wait. */
const DEFAULT_RETRY_AFTER_MS = 30_000;
/** Pause before retrying the same model after a 503 (they're often brief). */
const QUICK_RETRY_MS = 1_500;

export function createGeminiParser(): ReceiptParser {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new ReceiptAiError("not_configured", "GEMINI_API_KEY is not set.");
  }
  const models = geminiModelChain(
    process.env.GEMINI_RECEIPT_MODEL,
    process.env.GEMINI_RECEIPT_FALLBACK_MODELS || undefined,
  );
  const ai = new GoogleGenAI({ apiKey });

  async function callModel(
    model: string,
    { image, mimeType, prompt, jsonSchema }: Parameters<ReceiptParser["readReceipt"]>[0],
    signal: AbortSignal,
  ): Promise<unknown> {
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
          httpOptions: { timeout: TIMEOUT_MS },
          abortSignal: signal,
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
  }

  return {
    provider: "gemini",
    model: models[0],
    /**
     * Gemini is sometimes overloaded (503) or slow (hangs, then 504). So:
     * the main model, once more after a short pause if it was unavailable,
     * and the backup models raced alongside once main is slow (12 s) or has
     * failed (readWithHedge). Rate limits, a bad key, rejected requests and
     * bad JSON from the main model aren't retried here: the job decides.
     */
    async readReceipt(input) {
      const { value, model } = await readWithHedge({
        models,
        call: (model, signal) => callModel(model, input, signal),
        hedgeAfterMs: HEDGE_AFTER_MS,
        quickRetryMs: QUICK_RETRY_MS,
        isRetryable: (error) => error instanceof ReceiptAiError && error.kind === "unavailable",
        // A backup model id that doesn't exist (404) is skipped.
        isSkippable: (error) => error instanceof ReceiptAiError && error.kind === "rejected",
        onAttemptFailed: (model, error) =>
          console.warn(
            `[FoodSense] ${model}: ${error instanceof Error ? error.message : "failed"}`,
          ),
      });
      return { raw: value, model };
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
