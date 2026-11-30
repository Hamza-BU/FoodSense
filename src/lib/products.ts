import "server-only";

import { and, eq, isNull, or, sql } from "drizzle-orm";

import { db } from "@/db";
import { products, type Product } from "@/db/schema";
import { mapOffCategories } from "@/lib/category-mapping";
import type { OffLookup } from "@/lib/open-food-facts";

// The products table: a shared barcode → product cache. Rules:
// - A "found" row is final for lookups: we never call Open Food Facts again.
// - A "not_found" row is re-checked on OFF after NOT_FOUND_RECHECK_DAYS.
// - OFF data never overwrites a product a user added (source = user), and a
//   "not_found" result never overwrites a "found" row.
// - User input never overwrites a found product (from OFF or another user):
//   it only fills in a barcode with no details yet (no row, or "not_found"),
//   and fills in a found product's category when we couldn't map one.

export const NOT_FOUND_RECHECK_DAYS = 7;

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function getProduct(barcode: string): Promise<Product | null> {
  const [row] = await db.select().from(products).where(eq(products.barcode, barcode)).limit(1);
  return row ?? null;
}

/** Whether a not_found row is recent enough to trust without asking OFF again. */
export function isFreshNotFound(product: Product, now = new Date()): boolean {
  const ageMs = now.getTime() - product.lastCheckedAt.getTime();
  return product.lookupStatus === "not_found" && ageMs < NOT_FOUND_RECHECK_DAYS * 86_400_000;
}

/**
 * Saves an Open Food Facts answer (found or not found) and returns the row as
 * it now stands, which may be a row someone else saved meanwhile.
 */
export async function saveOffLookup(
  barcode: string,
  lookup: Extract<OffLookup, { status: "found" | "not_found" }>,
): Promise<Product> {
  const now = new Date();

  if (lookup.status === "found") {
    const p = lookup.product;
    await db
      .insert(products)
      .values({
        barcode,
        name: p.name,
        brand: p.brand,
        packageQuantity: p.packageQuantity,
        imageUrl: p.imageUrl,
        categorySlug: mapOffCategories(p.categoriesTags),
        offCategories: p.categoriesTags,
        source: "open_food_facts",
        lookupStatus: "found",
        lastCheckedAt: now,
      })
      .onConflictDoUpdate({
        target: products.barcode,
        set: {
          name: sql`excluded.name`,
          brand: sql`excluded.brand`,
          packageQuantity: sql`excluded.package_quantity`,
          imageUrl: sql`excluded.image_url`,
          categorySlug: sql`excluded.category_slug`,
          offCategories: sql`excluded.off_categories`,
          source: sql`excluded.source`,
          lookupStatus: sql`excluded.lookup_status`,
          lastCheckedAt: sql`excluded.last_checked_at`,
        },
        // Never replace a product a user added.
        setWhere: or(
          eq(products.lookupStatus, "not_found"),
          eq(products.source, "open_food_facts"),
        ),
      });
  } else {
    await db
      .insert(products)
      .values({
        barcode,
        source: "open_food_facts",
        lookupStatus: "not_found",
        lastCheckedAt: now,
      })
      .onConflictDoUpdate({
        target: products.barcode,
        set: { lastCheckedAt: sql`excluded.last_checked_at` },
        // Only refresh an existing not_found row; never downgrade a found one.
        setWhere: eq(products.lookupStatus, "not_found"),
      });
  }

  const saved = await getProduct(barcode);
  if (!saved) throw new Error(`Product ${barcode} missing right after upsert`);
  return saved;
}

/**
 * When a user adds an item for a barcode we had no details for, remember what
 * they entered so the next scan (by anyone) is prefilled. Runs inside the
 * add-item transaction, before the item insert (inventory_items references
 * products). Found products, from OFF or other users, keep their details;
 * only a missing category (OFF tags we couldn't map) is filled in with the
 * one the user chose.
 */
export async function rememberUserProduct(
  tx: Tx,
  {
    barcode,
    name,
    categorySlug,
    userId,
  }: { barcode: string; name: string; categorySlug: string; userId: string },
): Promise<void> {
  const now = new Date();
  await tx
    .insert(products)
    .values({
      barcode,
      name,
      categorySlug,
      source: "user",
      lookupStatus: "found",
      createdBy: userId,
      lastCheckedAt: now,
    })
    .onConflictDoUpdate({
      target: products.barcode,
      set: {
        name: sql`excluded.name`,
        categorySlug: sql`excluded.category_slug`,
        source: sql`excluded.source`,
        lookupStatus: sql`excluded.lookup_status`,
        createdBy: sql`excluded.created_by`,
        lastCheckedAt: sql`excluded.last_checked_at`,
      },
      setWhere: eq(products.lookupStatus, "not_found"),
    });

  // A found product whose category we couldn't work out: use the user's.
  await tx
    .update(products)
    .set({ categorySlug })
    .where(and(eq(products.barcode, barcode), isNull(products.categorySlug)));
}
