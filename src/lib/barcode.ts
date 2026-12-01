// Barcode normalization: one canonical key per product, so a can scanned as
// UPC-A (12 digits) and the same can typed as EAN-13 (13 digits) hit the same
// products row. Pure; unit-tested in barcode.test.ts.
//
// Accepted (spaces and dashes are ignored):
//   EAN-13 (13 digits)            → itself
//   EAN-8  (8 digits)             → itself
//   UPC-A  (12 digits)            → "0" + UPC-A (13-digit EAN)
//   UPC-E  (8 digits, starting 0 or 1, when not a valid EAN-8)
//                                 → expanded to UPC-A → 13-digit EAN
//   GTIN-14 starting with "0"     → the 13-digit EAN inside it
// The check digit is always validated.

export type BarcodeFormat = "ean13" | "ean8" | "upca" | "upce" | "gtin14";

export type NormalizedBarcode =
  | { ok: true; barcode: string; format: BarcodeFormat }
  | { ok: false; error: string };

/** GS1 check digit for the digits before it (works for EAN-8, UPC-A, EAN-13, GTIN-14). */
export function gtinCheckDigit(body: string): number {
  let sum = 0;
  // From the right: weights 3, 1, 3, 1, …
  for (let i = 0; i < body.length; i++) {
    const digit = Number(body[body.length - 1 - i]);
    sum += i % 2 === 0 ? digit * 3 : digit;
  }
  return (10 - (sum % 10)) % 10;
}

function hasValidCheckDigit(code: string): boolean {
  return gtinCheckDigit(code.slice(0, -1)) === Number(code.at(-1));
}

/**
 * Expands an 8-digit UPC-E (number system + 6 digits + check) to the 12-digit
 * UPC-A it stands for, or null if it isn't a valid UPC-E.
 */
export function expandUpcE(code: string): string | null {
  if (!/^[01]\d{7}$/.test(code)) return null;
  const ns = code[0];
  const [d1, d2, d3, d4, d5, d6] = code.slice(1, 7);
  const check = code[7];
  let body: string;
  switch (d6) {
    case "0":
    case "1":
    case "2":
      body = `${ns}${d1}${d2}${d6}0000${d3}${d4}${d5}`;
      break;
    case "3":
      body = `${ns}${d1}${d2}${d3}00000${d4}${d5}`;
      break;
    case "4":
      body = `${ns}${d1}${d2}${d3}${d4}00000${d5}`;
      break;
    default:
      body = `${ns}${d1}${d2}${d3}${d4}${d5}0000${d6}`;
  }
  return String(gtinCheckDigit(body)) === check ? `${body}${check}` : null;
}

export function normalizeBarcode(input: string): NormalizedBarcode {
  const code = input.replace(/[\s-]/g, "");
  if (code === "") return { ok: false, error: "Enter a barcode." };
  if (!/^\d+$/.test(code)) return { ok: false, error: "A barcode only has numbers." };

  switch (code.length) {
    case 13:
      return hasValidCheckDigit(code)
        ? { ok: true, barcode: code, format: "ean13" }
        : checkDigitError();
    case 12:
      return hasValidCheckDigit(code)
        ? { ok: true, barcode: `0${code}`, format: "upca" }
        : checkDigitError();
    case 8: {
      // An 8-digit code is EAN-8 if its check digit says so; otherwise try UPC-E.
      if (hasValidCheckDigit(code)) return { ok: true, barcode: code, format: "ean8" };
      const upcA = expandUpcE(code);
      return upcA ? { ok: true, barcode: `0${upcA}`, format: "upce" } : checkDigitError();
    }
    case 14:
      if (code.startsWith("0") && hasValidCheckDigit(code)) {
        return { ok: true, barcode: code.slice(1), format: "gtin14" };
      }
      return code.startsWith("0")
        ? checkDigitError()
        : { ok: false, error: "That looks like a case or pallet code, not a product barcode." };
    default:
      return {
        ok: false,
        error: "Barcodes have 8, 12 or 13 digits. Check the numbers under the bars.",
      };
  }
}

function checkDigitError(): NormalizedBarcode {
  return { ok: false, error: "That barcode doesn't look right. Check the numbers and try again." };
}

// ---------------------------------------------------------------- PLU codes
//
// Produce PLU codes (the number on fruit and vegetable stickers) aren't
// barcodes, and Open Food Facts doesn't have them:
//   4 digits, 3000-4999   conventional produce, e.g. 4011 = bananas
//   "9" + those 4 digits  organic, e.g. 94011 = organic bananas
// The old "8" prefix (GMO) is no longer used and is rejected.

export type ClassifiedCode =
  | { kind: "plu"; code: string; organic: boolean }
  | { kind: "barcode"; barcode: string; format: BarcodeFormat }
  | { kind: "invalid"; error: string };

function isPluRange(code: string): boolean {
  return /^[34]\d{3}$/.test(code);
}

/** Tells a produce PLU code from a product barcode, and normalizes either. */
export function classifyCode(input: string): ClassifiedCode {
  const code = input.replace(/[\s-]/g, "");

  if (/^\d{4}$/.test(code)) {
    return isPluRange(code)
      ? { kind: "plu", code, organic: false }
      : { kind: "invalid", error: "Produce codes are between 3000 and 4999." };
  }
  if (/^\d{5}$/.test(code)) {
    if (code.startsWith("9") && isPluRange(code.slice(1))) {
      return { kind: "plu", code: code.slice(1), organic: true };
    }
    return {
      kind: "invalid",
      error: "A 5-digit produce code starts with 9 (organic), like 94011.",
    };
  }

  const normalized = normalizeBarcode(code);
  return normalized.ok
    ? { kind: "barcode", barcode: normalized.barcode, format: normalized.format }
    : { kind: "invalid", error: normalized.error };
}

// First words that are names (varieties, places) and keep their capital in
// "Organic …"; anything else is lowercased ("Bananas" → "Organic bananas").
const PROPER_FIRST_WORDS = new Set([
  "Gala", "Fuji", "Honeycrisp", "Braeburn", "Granny", "Red Delicious", "Golden Delicious",
  "Pink", "Hass", "Bartlett", "Roma", "Brussels", "English", "Yukon", "Navel",
]);

/** "Bananas" → "Organic bananas"; "Gala apples" → "Organic Gala apples". */
export function organicName(name: string): string {
  const trimmed = name.trim();
  const startsProper = [...PROPER_FIRST_WORDS].some(
    (w) => trimmed === w || trimmed.startsWith(`${w} `),
  );
  const rest = startsProper ? trimmed : trimmed.charAt(0).toLowerCase() + trimmed.slice(1);
  return `Organic ${rest}`;
}

/** Undoes organicName for storing a code's base name: "Organic bananas" → "Bananas". */
export function stripOrganic(name: string): string {
  const rest = name.trim().replace(/^organic\s+/i, "");
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}

// ------------------------------------------------------------ camera scans

/** Formats the camera scanner looks for: product barcodes only. */
export const SCAN_FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e"] as const;
export type ScanFormat = (typeof SCAN_FORMATS)[number];

/**
 * Canonical barcode for a camera read, or null if it fails validation. The
 * detector tells us the format, so an 8-digit UPC-E is expanded as UPC-E even
 * when its digits would also pass as an EAN-8.
 */
export function normalizeScannedCode(raw: string, format: string): string | null {
  const digits = raw.replace(/[\s-]/g, "");
  if (format === "upc_e") {
    // Without its check digit we can't validate it, so only accept 8 digits.
    const upcA = digits.length === 8 ? expandUpcE(digits) : null;
    return upcA ? `0${upcA}` : null;
  }
  const normalized = normalizeBarcode(digits);
  return normalized.ok ? normalized.barcode : null;
}

/**
 * Guards against misreads: accepts a code only after the same valid code has
 * been read `required` times in a row. Feed it each successful read (already
 * normalized); frames with no read don't count either way. A different code
 * starts the count again.
 */
export function createScanConfirmer(required = 2) {
  let last: string | null = null;
  let count = 0;
  return {
    /** Returns the code once confirmed, otherwise null. */
    push(code: string | null): string | null {
      if (!code) return null;
      if (code === last) {
        count++;
      } else {
        last = code;
        count = 1;
      }
      return count >= required ? code : null;
    },
    reset() {
      last = null;
      count = 0;
    },
  };
}
