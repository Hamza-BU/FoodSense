import { describe, expect, it } from "vitest";

import { geminiModelChain } from "./models";

describe("geminiModelChain", () => {
  it("defaults to the lite model, falling back to 3.6-flash", () => {
    expect(geminiModelChain(undefined, undefined)).toEqual(["gemini-3.1-flash-lite", "gemini-3.6-flash"]);
    expect(geminiModelChain("  ", undefined)[0]).toBe("gemini-3.1-flash-lite");
  });

  it("takes a custom model and fallback list, without duplicates", () => {
    expect(geminiModelChain("gemini-x", " gemini-y , gemini-x ,, gemini-z")).toEqual([
      "gemini-x",
      "gemini-y",
      "gemini-z",
    ]);
  });

  it('turns fallbacks off with "none"', () => {
    expect(geminiModelChain("gemini-x", "none")).toEqual(["gemini-x"]);
  });
});
