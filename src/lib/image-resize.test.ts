import { describe, expect, it } from "vitest";

import { RECEIPT_MAX_SIDE, scaledSize } from "./image-resize";

describe("scaledSize", () => {
  it("scales a landscape photo so the longest side is the max", () => {
    expect(scaledSize(4032, 3024)).toEqual({ width: 1600, height: 1200 });
  });

  it("scales a portrait photo by its height", () => {
    expect(scaledSize(3024, 4032)).toEqual({ width: 1200, height: 1600 });
  });

  it("handles long, thin receipts", () => {
    expect(scaledSize(1000, 6000)).toEqual({ width: 267, height: 1600 });
  });

  it("never upscales a small image", () => {
    expect(scaledSize(800, 600)).toEqual({ width: 800, height: 600 });
    expect(scaledSize(RECEIPT_MAX_SIDE, 900)).toEqual({ width: 1600, height: 900 });
  });

  it("keeps at least 1 px on the short side", () => {
    expect(scaledSize(10, 100_000)).toEqual({ width: 1, height: 1600 });
  });

  it("takes a custom max side", () => {
    expect(scaledSize(2000, 1000, 500)).toEqual({ width: 500, height: 250 });
  });

  it("rejects invalid sizes", () => {
    expect(() => scaledSize(0, 100)).toThrow();
    expect(() => scaledSize(100, Number.NaN)).toThrow();
  });
});
