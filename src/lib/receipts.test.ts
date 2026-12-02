import { describe, expect, it } from "vitest";

import { isReceiptSettled, receiptFailureMessage, receiptStoragePath } from "./receipts";

describe("receipts helpers", () => {
  it("builds the storage path from the household and receipt ids", () => {
    expect(receiptStoragePath("h-1", "r-1")).toBe("h-1/r-1.jpg");
  });

  it("maps failure codes to friendly messages, unknown codes to the generic one", () => {
    expect(receiptFailureMessage("rate_limited")).toMatch(/try again in a minute/);
    expect(receiptFailureMessage("ApiError: 500 at gemini.ts:42")).toBe(
      receiptFailureMessage("unknown"),
    );
  });

  it("knows when to stop polling", () => {
    expect(isReceiptSettled("processing")).toBe(false);
    expect(isReceiptSettled("uploaded")).toBe(false);
    expect(isReceiptSettled("parsed")).toBe(true);
    expect(isReceiptSettled("failed")).toBe(true);
  });
});
