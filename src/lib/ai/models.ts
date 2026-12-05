// Which Gemini models we use. Pure (no SDK), so it can be unit-tested.

/**
 * Stable Flash-Lite model on the free tier; the default for receipts
 * (GEMINI_RECEIPT_MODEL) and recipes (GEMINI_RECIPE_MODEL). Measured on a real
 * 8-line receipt (Dec 2026, free tier): gemini-3.1-flash-lite ~5 s;
 * gemini-3.6-flash ~11 s; gemini-3.5-flash ~41 s; gemini-3.5-flash-lite 64–81 s
 * (over our timeout), so the newer lite model is NOT the faster one here.
 */
export const DEFAULT_GEMINI_MODEL = "gemini-3.1-flash-lite";

/**
 * Default for shelf scans (FRIDGE_AI_MODEL): a photo of a shelf is harder to
 * read than a receipt (many small, overlapping items, no text to go by) and
 * the answer is short, so the stronger Flash model is worth its few extra
 * seconds. Its backup is the Flash-Lite default.
 */
export const DEFAULT_FRIDGE_MODEL = "gemini-3.6-flash";

/**
 * Tried in order when the main model is overloaded (503) or unreachable.
 * Override with GEMINI_RECEIPT_FALLBACK_MODELS (comma-separated; "none" for no
 * fallback). gemini-3.6-flash is slower (~11 s) but a separate capacity pool.
 */
export const DEFAULT_GEMINI_FALLBACK_MODELS = ["gemini-3.6-flash"];

/** Main model (else `defaultModel`), then fallbacks (no duplicates). */
export function geminiModelChain(
  main: string | undefined,
  fallbacks: string | undefined,
  defaultModel: string = DEFAULT_GEMINI_MODEL,
): string[] {
  const first = main?.trim() || defaultModel;
  const rest =
    fallbacks === undefined
      ? DEFAULT_GEMINI_FALLBACK_MODELS
      : fallbacks.trim().toLowerCase() === "none"
        ? []
        : fallbacks.split(",").map((m) => m.trim()).filter(Boolean);
  return [...new Set([first, ...rest])];
}
