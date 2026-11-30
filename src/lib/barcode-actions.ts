"use server";

import { eq } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/db";
import { categories, type Product, type StorageLocation } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { classifyCode, organicName } from "@/lib/barcode";
import { addDays, isCalendarDate, predictExpiryDate, today } from "@/lib/expiry";
import { getShelfLifeDays } from "@/lib/expiry-server";
import { requireActiveHousehold } from "@/lib/household";
import { fetchOffProduct } from "@/lib/open-food-facts";
import { getPluCode } from "@/lib/plu";
import { getProduct, isFreshNotFound, saveOffLookup } from "@/lib/products";

// Barcode and produce-code lookup.
// Barcodes:
//   1. our products table: a "found" row is returned straight away; a
//      "not_found" row checked in the last 7 days is returned as not found;
//   2. otherwise Open Food Facts, and the answer is saved to products.
// Produce PLU codes (4 digits, or 9 + 4 digits for organic): our plu_codes
// table ONLY. Open Food Facts doesn't have them and is never called.
// Returns what the add form needs to be prefilled.

export type ProductInfo = {
  barcode: string;
  name: string;
  brand: string | null;
  packageQuantity: string | null;
  imageUrl: string | null;
  source: Product["source"];
};

export type ProductSuggestion = {
  /** Our category, or null if we couldn't tell. */
  categorySlug: string | null;
  /** The category's default location. */
  location: StorageLocation | null;
  /** Predicted expiry if bought today (same helpers as the server's add action). */
  predictedExpiryDate: string | null;
};

export type PluInfo = {
  /** The 4-digit base code. */
  code: string;
  organic: boolean;
  /** Display name, with "Organic" added for organic codes. */
  name: string;
};

export type BarcodeLookupResult =
  | { status: "invalid"; error: string }
  | { status: "found"; product: ProductInfo; suggestion: ProductSuggestion }
  | { status: "not_found"; barcode: string }
  | { status: "unavailable"; barcode: string }
  | { status: "plu_found"; plu: PluInfo; suggestion: ProductSuggestion }
  | { status: "plu_not_found"; code: string; organic: boolean };

const inputSchema = z.object({
  code: z.string().max(64),
  // The device's date, for the predicted expiry. The server doesn't know the
  // user's timezone, so it only accepts dates within a day of UTC today.
  today: z
    .string()
    .refine(isCalendarDate)
    .refine((d) => d >= addDays(today("UTC"), -1) && d <= addDays(today("UTC"), 1)),
});

export async function lookupBarcode(raw: {
  code: string;
  today: string;
}): Promise<BarcodeLookupResult> {
  // Logged in, with an active household (redirects otherwise).
  await requireUser();
  await requireActiveHousehold();

  const parsed = inputSchema.safeParse(raw);
  if (!parsed.success) return { status: "invalid", error: "Enter a barcode." };

  const classified = classifyCode(parsed.data.code);
  if (classified.kind === "invalid") return { status: "invalid", error: classified.error };
  if (classified.kind === "plu") {
    return lookupPlu(classified.code, classified.organic, parsed.data.today);
  }
  const { barcode } = classified;

  let product = await getProduct(barcode);

  if (!product || (product.lookupStatus === "not_found" && !isFreshNotFound(product))) {
    const off = await fetchOffProduct(barcode);
    if (off.status === "unavailable") {
      // OFF is down or slow. If we already knew it wasn't there, say so
      // (the user can still add it); otherwise we can't tell.
      return product ? { status: "not_found", barcode } : { status: "unavailable", barcode };
    }
    product = await saveOffLookup(barcode, off);
  }

  if (product.lookupStatus === "not_found" || !product.name) {
    return { status: "not_found", barcode };
  }

  return {
    status: "found",
    product: {
      barcode,
      name: product.name,
      brand: product.brand,
      packageQuantity: product.packageQuantity,
      imageUrl: product.imageUrl,
      source: product.source,
    },
    suggestion: await suggestionFor(product.categorySlug, parsed.data.today),
  };
}

/** Produce codes: our plu_codes table only, never Open Food Facts. */
async function lookupPlu(
  code: string,
  organic: boolean,
  today: string,
): Promise<BarcodeLookupResult> {
  const row = await getPluCode(code);
  if (!row) return { status: "plu_not_found", code, organic };
  return {
    status: "plu_found",
    plu: { code, organic, name: organic ? organicName(row.name) : row.name },
    // The code's own location (e.g. bananas → pantry) beats the category's.
    suggestion: await suggestionFor(row.categorySlug, today, row.defaultLocation),
  };
}

async function suggestionFor(
  categorySlug: string | null,
  purchaseDate: string,
  locationOverride: StorageLocation | null = null,
): Promise<ProductSuggestion> {
  if (!categorySlug) {
    return { categorySlug: null, location: locationOverride, predictedExpiryDate: null };
  }

  const [category] = await db
    .select({ defaultLocation: categories.defaultLocation })
    .from(categories)
    .where(eq(categories.slug, categorySlug))
    .limit(1);
  if (!category) return { categorySlug: null, location: null, predictedExpiryDate: null };

  const location = locationOverride ?? category.defaultLocation;
  const days = await getShelfLifeDays(categorySlug, location);
  const { expiryDate } = predictExpiryDate({ purchaseDate, days });
  return { categorySlug, location, predictedExpiryDate: expiryDate };
}
