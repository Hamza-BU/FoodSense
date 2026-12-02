// Which Gemini models read receipts. Pure (no SDK), so it can be unit-tested.

/**
 * Stable Flash-Lite model with image input on the free tier. Measured on a
 * real 8-line receipt (Dec 2026, free tier): gemini-3.1-flash-lite ~5 s;
 * gemini-3.6-flash ~11 s; gemini-3.5-flash ~41 s; gemini-3.5-flash-lite 64–81 s
 * (over our timeout), so the newer lite model is NOT the faster one here.
 */
export const DEFAULT_GEMINI_RECEIPT_MODEL = "gemini-3.1-flash-lite";

/**
 * Tried in order when the main model is overloaded (503) or unreachable.
 * Override with GEMINI_RECEIPT_FALLBACK_MODELS (comma-separated; "none" for no
 * fallback). gemini-3.6-flash is slower (~11 s) but a separate capacity pool.
 */
export const DEFAULT_GEMINI_FALLBACK_MODELS = ["gemini-3.6-flash"];

/** Main model, then fallbacks (no duplicates). */
export function geminiModelChain(
  main: string | undefined,
  fallbacks: string | undefined,
): string[] {
  const first = main?.trim() || DEFAULT_GEMINI_RECEIPT_MODEL;
  const rest =
    fallbacks === undefined
      ? DEFAULT_GEMINI_FALLBACK_MODELS
      : fallbacks.trim().toLowerCase() === "none"
        ? []
        : fallbacks.split(",").map((m) => m.trim()).filter(Boolean);
  return [...new Set([first, ...rest])];
}
