import { describe, expect, it } from "vitest";

import { isUsableSecret, signUnsubscribeToken, verifyUnsubscribeToken } from "./unsubscribe-token";

const SECRET = "a".repeat(64);
const USER = "6f1c2a4e-8b0d-4c39-9e57-2d1f0a3b4c5d";
const OTHER_USER = "0b9a8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d";

describe("unsubscribe tokens", () => {
  it("accepts a token signed for this user", () => {
    const token = signUnsubscribeToken(USER, SECRET);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(verifyUnsubscribeToken(USER, token, SECRET)).toBe(true);
  });

  it("rejects a tampered token", () => {
    const token = signUnsubscribeToken(USER, SECRET);
    const flipped = (token[0] === "A" ? "B" : "A") + token.slice(1);
    expect(verifyUnsubscribeToken(USER, flipped, SECRET)).toBe(false);
    expect(verifyUnsubscribeToken(USER, token.slice(0, -1), SECRET)).toBe(false);
    expect(verifyUnsubscribeToken(USER, `${token}x`, SECRET)).toBe(false);
    expect(verifyUnsubscribeToken(USER, "", SECRET)).toBe(false);
  });

  it("rejects another user's token, and a token from another secret", () => {
    const token = signUnsubscribeToken(USER, SECRET);
    expect(verifyUnsubscribeToken(OTHER_USER, token, SECRET)).toBe(false);
    expect(verifyUnsubscribeToken(USER, token, "b".repeat(64))).toBe(false);
  });

  it("refuses missing or short secrets", () => {
    expect(isUsableSecret(undefined)).toBe(false);
    expect(isUsableSecret("short")).toBe(false);
    expect(isUsableSecret(SECRET)).toBe(true);
    expect(() => signUnsubscribeToken(USER, "short")).toThrow();
    expect(verifyUnsubscribeToken(USER, signUnsubscribeToken(USER, SECRET), "")).toBe(false);
  });
});
