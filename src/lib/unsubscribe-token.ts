import { createHmac, timingSafeEqual } from "node:crypto";

// Signed one-click unsubscribe links (no login needed): the token is
// HMAC-SHA256 of the user id with EMAIL_UNSUBSCRIBE_SECRET. It doesn't expire
// (an old email's link should still work); changing the secret invalidates
// every link already sent. Node-only (crypto), no database: unit-tested.

const PURPOSE = "foodsense:email-unsubscribe:v1:";
const MIN_SECRET_LENGTH = 32;

/** Whether a secret is long enough to use (`openssl rand -hex 32` gives 64 characters). */
export function isUsableSecret(secret: string | null | undefined): secret is string {
  return typeof secret === "string" && secret.length >= MIN_SECRET_LENGTH;
}

function hmac(userId: string, secret: string): Buffer {
  return createHmac("sha256", secret).update(PURPOSE + userId).digest();
}

/** The token for this user's unsubscribe link (base64url, 43 characters). */
export function signUnsubscribeToken(userId: string, secret: string): string {
  if (!isUsableSecret(secret)) throw new Error("EMAIL_UNSUBSCRIBE_SECRET is missing or too short");
  return hmac(userId, secret).toString("base64url");
}

/** True only if `token` was signed for exactly this user id with this secret. Constant-time compare. */
export function verifyUnsubscribeToken(userId: string, token: string, secret: string): boolean {
  if (!isUsableSecret(secret) || !/^[A-Za-z0-9_-]{43}$/.test(token)) return false;
  const expected = hmac(userId, secret);
  const given = Buffer.from(token, "base64url");
  return given.length === expected.length && timingSafeEqual(given, expected);
}
