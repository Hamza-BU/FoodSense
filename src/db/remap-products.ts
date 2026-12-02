// Re-runs the Open Food Facts category mapping on every cached OFF product,
// using its stored off_categories, and updates category_slug where the result
// changed. Run with `npm run db:remap-products` after changing
// src/lib/category-mapping.ts (and after `npm run db:seed` if you added
// categories). Safe to run more than once.
//
// - Only source = open_food_facts, lookup_status = found. User-entered
//   products (source = user) are never touched.
// - If the mapping now finds nothing (null), the current category is kept:
//   it may be one a user picked for an unmapped product.
// - Existing inventory items keep the category they were saved with.
//
// Standalone script: makes its own connection (like seed.ts) because "@/db"
// is server-only.

import { config } from "dotenv";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { mapOffCategories } from "../lib/category-mapping";
import { categories, products } from "./schema";

config({ path: ".env.local", quiet: true });

async function main() {
  const url = process.env.DIRECT_URL || process.env.DATABASE_URL;
  if (!url) throw new Error("Missing DIRECT_URL (or DATABASE_URL). Set it in .env.local.");

  const client = postgres(url, { prepare: false, max: 1, max_pipeline: 1 }); // max_pipeline: see src/db/index.ts
  const db = drizzle(client);

  try {
    const known = new Set(
      (await db.select({ slug: categories.slug }).from(categories)).map((c) => c.slug),
    );
    const rows = await db
      .select({
        barcode: products.barcode,
        name: products.name,
        categorySlug: products.categorySlug,
        offCategories: products.offCategories,
      })
      .from(products)
      .where(and(eq(products.source, "open_food_facts"), eq(products.lookupStatus, "found")));

    let changed = 0;
    let missing = 0;
    for (const row of rows) {
      const mapped = mapOffCategories(row.offCategories);
      if (!mapped || mapped === row.categorySlug) continue;
      if (!known.has(mapped)) {
        missing++;
        console.warn(
          `  skip ${row.barcode} ${row.name}: category "${mapped}" doesn't exist yet (run npm run db:seed first)`,
        );
        continue;
      }
      await db
        .update(products)
        .set({ categorySlug: mapped })
        .where(and(eq(products.barcode, row.barcode), eq(products.source, "open_food_facts")));
      changed++;
      console.log(`  ${row.barcode}  ${row.name}: ${row.categorySlug ?? "(none)"} → ${mapped}`);
    }

    console.log(
      `Checked ${rows.length} Open Food Facts products: ${changed} updated` +
        (missing ? `, ${missing} skipped (missing categories)` : "") +
        ".",
    );
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
