// Errors from AI providers, by kind. Pure: safe to import anywhere.

/**
 * Known failure kinds. Callers decide retries from these:
 * rate_limited → retry after a delay; unavailable / bad_response → retry;
 * rejected / not_configured → give up.
 */
export type AiErrorKind =
  | "rate_limited"
  | "unavailable"
  | "bad_response"
  | "rejected"
  | "not_configured";

export class AiError extends Error {
  readonly kind: AiErrorKind;
  /** For rate_limited: how long the provider asked us to wait, if it said. */
  readonly retryAfterMs: number | null;

  constructor(
    kind: AiErrorKind,
    message: string,
    options: { retryAfterMs?: number | null; cause?: unknown } = {},
  ) {
    super(message, { cause: options.cause });
    this.name = "AiError";
    this.kind = kind;
    this.retryAfterMs = options.retryAfterMs ?? null;
  }
}
