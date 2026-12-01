import { describe, expect, it } from "vitest";

import {
  classifyCode,
  createScanConfirmer,
  expandUpcE,
  gtinCheckDigit,
  normalizeBarcode,
  normalizeScannedCode,
  organicName,
  stripOrganic,
} from "./barcode";

describe("gtinCheckDigit", () => {
  it("computes GS1 check digits", () => {
    expect(gtinCheckDigit("400638133393")).toBe(1); // EAN-13 4006381333931
    expect(gtinCheckDigit("9638507")).toBe(4); // EAN-8 96385074
    expect(gtinCheckDigit("03600029145")).toBe(2); // UPC-A 036000291452
    expect(gtinCheckDigit("301762042200")).toBe(3); // EAN-13 3017620422003
  });
});

describe("normalizeBarcode", () => {
  it("accepts a valid EAN-13 as is", () => {
    expect(normalizeBarcode("4006381333931")).toEqual({
      ok: true,
      barcode: "4006381333931",
      format: "ean13",
    });
    expect(normalizeBarcode("3017620422003")).toMatchObject({ ok: true, barcode: "3017620422003" });
  });

  it("ignores spaces and dashes", () => {
    expect(normalizeBarcode(" 4 006381-333931 ")).toMatchObject({
      ok: true,
      barcode: "4006381333931",
    });
  });

  it("turns UPC-A into the 13-digit EAN with a leading 0 (one key per product)", () => {
    const upcA = normalizeBarcode("036000291452");
    const ean = normalizeBarcode("0036000291452");
    expect(upcA).toEqual({ ok: true, barcode: "0036000291452", format: "upca" });
    expect(ean).toMatchObject({ ok: true, barcode: "0036000291452" });
  });

  it("accepts EAN-8", () => {
    expect(normalizeBarcode("96385074")).toEqual({ ok: true, barcode: "96385074", format: "ean8" });
  });

  it("expands UPC-E to the same key as its UPC-A", () => {
    expect(expandUpcE("04252614")).toBe("042100005264");
    expect(normalizeBarcode("04252614")).toEqual({
      ok: true,
      barcode: "0042100005264",
      format: "upce",
    });
    expect(normalizeBarcode("042100005264")).toMatchObject({ barcode: "0042100005264" });
  });

  it("handles each UPC-E expansion pattern", () => {
    // Last digit 0-2, 3, 4 and 5-9 expand differently.
    expect(expandUpcE("01234505")).toBe("012000003455");
    expect(expandUpcE("01234531")).toBe("012300000451");
    expect(expandUpcE("01234543")).toBe("012340000053");
    expect(expandUpcE("01234558")).toBe("012345000058");
    expect(expandUpcE("01234559")).toBeNull(); // wrong check digit
    expect(expandUpcE("21234558")).toBeNull(); // number system must be 0 or 1
  });

  it("unwraps a GTIN-14 that starts with 0", () => {
    expect(normalizeBarcode("04006381333931")).toEqual({
      ok: true,
      barcode: "4006381333931",
      format: "gtin14",
    });
  });

  it("rejects a wrong check digit", () => {
    expect(normalizeBarcode("4006381333932")).toMatchObject({ ok: false });
    expect(normalizeBarcode("036000291453")).toMatchObject({ ok: false });
  });

  it("rejects letters, wrong lengths and empty input", () => {
    expect(normalizeBarcode("")).toMatchObject({ ok: false, error: "Enter a barcode." });
    expect(normalizeBarcode("40063813339X1")).toMatchObject({ ok: false });
    expect(normalizeBarcode("12345")).toMatchObject({ ok: false });
    expect(normalizeBarcode("1234567890")).toMatchObject({ ok: false });
  });
});

describe("classifyCode", () => {
  it("treats 4 digits in 3000-4999 as a produce PLU code", () => {
    expect(classifyCode("4011")).toEqual({ kind: "plu", code: "4011", organic: false });
    expect(classifyCode("3000")).toEqual({ kind: "plu", code: "3000", organic: false });
    expect(classifyCode("4999")).toEqual({ kind: "plu", code: "4999", organic: false });
    expect(classifyCode(" 40 11 ")).toEqual({ kind: "plu", code: "4011", organic: false });
  });

  it("treats 9 + a PLU as organic, and strips the 9", () => {
    expect(classifyCode("94011")).toEqual({ kind: "plu", code: "4011", organic: true });
  });

  it("rejects other 4- and 5-digit codes, including the retired 8 prefix", () => {
    expect(classifyCode("12345")).toMatchObject({ kind: "invalid" });
    expect(classifyCode("84011")).toMatchObject({ kind: "invalid" });
    expect(classifyCode("95011")).toMatchObject({ kind: "invalid" });
    expect(classifyCode("2999")).toMatchObject({ kind: "invalid" });
    expect(classifyCode("5000")).toMatchObject({ kind: "invalid" });
  });

  it("still handles EAN and UPC barcodes", () => {
    expect(classifyCode("3017620422003")).toEqual({
      kind: "barcode",
      barcode: "3017620422003",
      format: "ean13",
    });
    expect(classifyCode("036000291452")).toEqual({
      kind: "barcode",
      barcode: "0036000291452",
      format: "upca",
    });
    expect(classifyCode("96385074")).toMatchObject({ kind: "barcode", format: "ean8" });
    expect(classifyCode("4006381333932")).toMatchObject({ kind: "invalid" });
  });
});

describe("organicName / stripOrganic", () => {
  it("prefixes Organic, lowercasing common nouns but not variety names", () => {
    expect(organicName("Bananas")).toBe("Organic bananas");
    expect(organicName("Green bell peppers")).toBe("Organic green bell peppers");
    expect(organicName("Gala apples (large)")).toBe("Organic Gala apples (large)");
    expect(organicName("Red Delicious apples")).toBe("Organic Red Delicious apples");
    expect(organicName("Hass avocados")).toBe("Organic Hass avocados");
  });

  it("strips Organic to store the base name", () => {
    expect(stripOrganic("Organic bananas")).toBe("Bananas");
    expect(stripOrganic("organic Gala apples")).toBe("Gala apples");
    expect(stripOrganic("Dragon fruit")).toBe("Dragon fruit");
  });
});

describe("normalizeScannedCode", () => {
  it("normalizes camera reads the same way as typed codes", () => {
    expect(normalizeScannedCode("3017620422003", "ean_13")).toBe("3017620422003");
    expect(normalizeScannedCode("036000291452", "upc_a")).toBe("0036000291452");
    expect(normalizeScannedCode("96385074", "ean_8")).toBe("96385074");
  });

  it("expands UPC-E using the reported format", () => {
    expect(normalizeScannedCode("04252614", "upc_e")).toBe("0042100005264");
    // 6-digit UPC-E without its check digit can't be validated.
    expect(normalizeScannedCode("425261", "upc_e")).toBeNull();
  });

  it("rejects reads that fail the check digit", () => {
    expect(normalizeScannedCode("3017620422004", "ean_13")).toBeNull();
    expect(normalizeScannedCode("04252615", "upc_e")).toBeNull();
  });
});

describe("createScanConfirmer", () => {
  it("accepts a code only after the same code is read twice in a row", () => {
    const confirm = createScanConfirmer();
    expect(confirm.push("3017620422003")).toBeNull();
    expect(confirm.push("3017620422003")).toBe("3017620422003");
  });

  it("starts over when a different code is read", () => {
    const confirm = createScanConfirmer();
    expect(confirm.push("3017620422003")).toBeNull();
    expect(confirm.push("0036000291452")).toBeNull();
    expect(confirm.push("3017620422003")).toBeNull();
    expect(confirm.push("3017620422003")).toBe("3017620422003");
  });

  it("ignores empty frames and can be reset", () => {
    const confirm = createScanConfirmer();
    expect(confirm.push("96385074")).toBeNull();
    expect(confirm.push(null)).toBeNull();
    expect(confirm.push("96385074")).toBe("96385074");
    confirm.reset();
    expect(confirm.push("96385074")).toBeNull();
  });
});
