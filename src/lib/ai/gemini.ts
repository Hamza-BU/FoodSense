import "server-only";

import { ApiError, GoogleGenAI, type Part } from "@google/genai";

import { AiError } from "./errors";
import { readWithHedge } from "./hedge";

// The shared Gemini client (official @google/genai SDK), used by receipts
// (src/lib/receipt-ai/gemini.ts) and recipes (src/lib/recipes/ai-recipe.ts).
// One call asks for JSON matching a schema (structured output via
// responseJsonSchema), with our retries, backup models and error kinds:
//
// - main model; once more after 1.5 s if it was unavailable (503/timeout);
// - backup models raced alongside once main is slow (12 s) or has failed
//   (readWithHedge); the first answer wins, the rest are aborted;
// - SDK errors → AiError kinds (429 rate_limited with the provider's delay,
//   401/403 not_configured, 5xx/network unavailable, other 4xx rejected,
//   bad JSON bad_response). Messages stay generic: no keys, no bodies.

/**
 * Per call. A normal answer takes 2–15 s; Gemini sometimes hangs ~45 s and
 * then answers 504, so give up sooner and retry or let the backup win.
 */
const TIMEOUT_MS = 25_000;
/** Start the backup model too if the main one hasn't answered by then. */
const HEDGE_AFTER_MS = 12_000;
/** Used when a 429 doesn't say how long to wait. */
const DEFAULT_RETRY_AFTER_MS = 30_000;
/** Pause before retrying the same model after a 503 (they're often brief). */
const QUICK_RETRY_MS = 1_500;

let client: GoogleGenAI | null = null;

function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new AiError("not_configured", "GEMINI_API_KEY is not set.");
  client ??= new GoogleGenAI({ apiKey });
  return client;
}

export type GenerateJsonInput = {
  /** Main model first, then backups (see geminiModelChain). */
  models: readonly string[];
  /** The prompt and any inline data (e.g. a JPEG), in order. */
  parts: Part[];
  /** JSON Schema for the answer. */
  jsonSchema: Record<string, unknown>;
  /** 0 for extraction (receipts); higher for variety (recipes). */
  temperature?: number;
  /** Label for logs, e.g. "receipt" or "recipe". */
  label?: string;
};

/** One model, one call: the parsed JSON, or an AiError. */
async function callModel(
  model: string,
  { parts, jsonSchema, temperature = 0 }: GenerateJsonInput,
  signal: AbortSignal,
): Promise<unknown> {
  let responseText: string | undefined;
  try {
    const response = await getClient().models.generateContent({
      model,
      contents: [{ role: "user", parts }],
      config: {
        responseMimeType: "application/json",
        responseJsonSchema: jsonSchema,
        temperature,
        httpOptions: { timeout: TIMEOUT_MS },
        abortSignal: signal,
        // No thinkingConfig: the default model doesn't think, and setting a
        // level isn't supported by every model (the model ids are configurable).
      },
    });
    responseText = response.text;
  } catch (error) {
    throw toAiError(error);
  }

  if (!responseText) throw new AiError("bad_response", "Gemini returned no text.");
  try {
    return JSON.parse(responseText) as unknown;
  } catch (error) {
    throw new AiError("bad_response", "Gemini returned invalid JSON.", { cause: error });
  }
}

/**
 * Asks Gemini for JSON matching `jsonSchema`, with quick retry, backup models
 * and error kinds (see the top of this file). Returns the raw JSON
 * (unvalidated: callers validate it) and which model answered.
 */
export async function generateJson(input: GenerateJsonInput): Promise<{ raw: unknown; model: string }> {
  getClient(); // not_configured before any attempt
  const { value, model } = await readWithHedge({
    models: input.models,
    call: (model, signal) => callModel(model, input, signal),
    hedgeAfterMs: HEDGE_AFTER_MS,
    quickRetryMs: QUICK_RETRY_MS,
    isRetryable: (error) => error instanceof AiError && error.kind === "unavailable",
    // A backup model id that doesn't exist (404) is skipped.
    isSkippable: (error) => error instanceof AiError && error.kind === "rejected",
    onAttemptFailed: (model, error) =>
      console.warn(
        `[FoodSense] ${input.label ?? "ai"} ${model}: ${error instanceof Error ? error.message : "failed"}`,
      ),
  });
  return { raw: value, model };
}

/** Maps SDK/network errors to our kinds. Messages stay generic (no keys, no bodies). */
function toAiError(error: unknown): AiError {
  if (error instanceof AiError) return error;
  if (error instanceof ApiError) {
    const status = error.status;
    if (status === 429) {
      return new AiError("rate_limited", "Gemini rate limit (429).", {
        retryAfterMs: retryDelayMs(error.message) ?? DEFAULT_RETRY_AFTER_MS,
      });
    }
    if (status === 401 || status === 403) {
      return new AiError("not_configured", `Gemini refused the API key (${status}).`);
    }
    if (status >= 500) return new AiError("unavailable", `Gemini server error (${status}).`);
    // 400 (e.g. bad image or schema), 404 (unknown model id), …
    return new AiError("rejected", `Gemini rejected the request (${status}).`);
  }
  // Timeouts and network errors.
  return new AiError("unavailable", "Couldn't reach Gemini.");
}

/** Gemini's 429 body includes RetryInfo, e.g. "retryDelay": "23s". */
function retryDelayMs(message: string): number | null {
  const match = /"?retryDelay"?\s*:\s*"(\d+(?:\.\d+)?)s"/.exec(message);
  if (!match) return null;
  const ms = Math.ceil(Number(match[1]) * 1000);
  return Number.isFinite(ms) && ms > 0 ? Math.min(ms, 5 * 60_000) : null;
}
