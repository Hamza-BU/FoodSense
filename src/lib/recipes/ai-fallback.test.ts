import { describe, expect, it } from "vitest";

import { aiFallbackReason, aiRecipesLeft } from "./ai-fallback";

const base = {
  usableItems: 6,
  spoonacular: "ok" as const,
  candidates: 20,
  ruleApplies: true,
  bestMeetsRule: true,
};

describe("aiFallbackReason (when /recipes generates an AI recipe)", () => {
  it("doesn't generate when Spoonacular's top recipe already uses 2+ urgent items", () => {
    expect(aiFallbackReason(base)).toBeNull();
  });

  it("doesn't generate when the rule doesn't apply (fewer than 2 urgent items)", () => {
    expect(aiFallbackReason({ ...base, ruleApplies: false, bestMeetsRule: false })).toBeNull();
  });

  it("generates when Spoonacular failed or is out of quota", () => {
    expect(aiFallbackReason({ ...base, spoonacular: "failed", candidates: 0 })).toBe("spoonacular_failed");
  });

  it("generates when Spoonacular found nothing", () => {
    expect(aiFallbackReason({ ...base, candidates: 0 })).toBe("no_results");
  });

  it("generates when no recipe uses 2+ of the urgent items", () => {
    expect(aiFallbackReason({ ...base, bestMeetsRule: false })).toBe("no_urgent_match");
  });

  it("never generates without usable food", () => {
    expect(aiFallbackReason({ ...base, usableItems: 0, spoonacular: "failed" })).toBeNull();
  });
});

describe("aiRecipesLeft", () => {
  it("counts down from 5 per 24 hours", () => {
    expect(aiRecipesLeft(0)).toBe(5);
    expect(aiRecipesLeft(4)).toBe(1);
    expect(aiRecipesLeft(7)).toBe(0);
  });
});
