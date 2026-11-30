// Seeds reference data: categories and shelf_life_rules.
// Run with `npm run db:seed` (after `npm run db:migrate`). Safe to run more
// than once: every row is upserted, so re-running updates the values in place.
//
// This is a standalone script, so it makes its own connection instead of
// importing "@/db" (which is server-only and meant for the Next.js app).

import { config } from "dotenv";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import {
  categories,
  shelfLifeRules,
  type NewCategory,
  type StorageLocation,
} from "./schema";

config({ path: ".env.local", quiet: true });

const SOURCE = "USDA FoodKeeper (approx.)";

type Rule = { days: number; notes?: string };
type CategorySeed = Omit<NewCategory, "sortOrder"> & {
  rules: Partial<Record<StorageLocation, Rule>>;
};

// Starter values, rounded down from USDA FoodKeeper guidance and taking the
// shorter end of each range (and the more perishable foods in each category).
// Refine later, e.g. from item_events. A missing location means "no rule": the
// location doesn't suit the food, and resolveShelfLifeDays (src/lib/expiry.ts)
// picks a cautious value (0 days if perishable, else the shortest rule).
const CATEGORIES: CategorySeed[] = [
  {
    slug: "fruit",
    name: "Fruit",
    defaultLocation: "fridge",
    avgPriceCents: 350,
    rules: {
      fridge: { days: 5, notes: "Berries 3-7 days; apples and citrus keep for weeks." },
      freezer: { days: 240, notes: "8-12 months." },
      pantry: { days: 3, notes: "Ripening fruit such as bananas; most fruit lasts longer chilled." },
    },
  },
  {
    slug: "vegetables",
    name: "Vegetables",
    defaultLocation: "fridge",
    avgPriceCents: 250,
    rules: {
      fridge: { days: 5, notes: "Most 3-7 days; roots like carrots keep for weeks." },
      freezer: { days: 240, notes: "Blanched or bought frozen: 8-12 months." },
      pantry: { days: 7, notes: "Potatoes and onions keep for weeks; tomatoes a few days." },
    },
  },
  {
    slug: "leafy-greens",
    name: "Leafy greens",
    defaultLocation: "fridge",
    avgPriceCents: 300,
    rules: {
      fridge: { days: 3, notes: "Lettuce, spinach, herbs, bagged salad: 3-7 days." },
      freezer: { days: 240, notes: "Cooking greens like spinach (blanched). Lettuce doesn't freeze." },
    },
  },
  {
    slug: "dairy",
    name: "Dairy",
    defaultLocation: "fridge",
    avgPriceCents: 350,
    rules: {
      fridge: { days: 7, notes: "Milk ~7 days after purchase; yogurt 1-2 weeks; butter longer." },
      freezer: { days: 90, notes: "Milk ~3 months; texture may change." },
    },
  },
  {
    slug: "cheese",
    name: "Cheese",
    defaultLocation: "fridge",
    avgPriceCents: 500,
    rules: {
      fridge: { days: 14, notes: "Soft cheese ~1 week; opened hard cheese 3-4 weeks." },
      freezer: { days: 120, notes: "Hard cheese ~6 months; best for cooking after." },
    },
  },
  {
    slug: "eggs",
    name: "Eggs",
    defaultLocation: "fridge",
    avgPriceCents: 400,
    rules: {
      fridge: { days: 21, notes: "In shell: 3-5 weeks." },
      freezer: { days: 365, notes: "Out of shell, beaten. Don't freeze in the shell." },
    },
  },
  {
    slug: "meat-poultry",
    name: "Raw meat & poultry",
    defaultLocation: "fridge",
    avgPriceCents: 900,
    rules: {
      fridge: { days: 2, notes: "Poultry and ground meat 1-2 days; steaks and chops 3-5." },
      freezer: { days: 120, notes: "Ground meat 3-4 months; whole cuts and poultry longer." },
    },
  },
  {
    slug: "seafood",
    name: "Fish & seafood",
    defaultLocation: "fridge",
    avgPriceCents: 1000,
    rules: {
      fridge: { days: 2, notes: "Fresh fish and shellfish: 1-2 days." },
      freezer: { days: 90, notes: "Fatty fish 2-3 months; lean fish longer." },
    },
  },
  {
    slug: "deli-cooked-meat",
    name: "Deli & cooked meat",
    defaultLocation: "fridge",
    avgPriceCents: 600,
    rules: {
      fridge: { days: 4, notes: "Opened lunch meat 3-5 days; unopened packs ~2 weeks." },
      freezer: { days: 60, notes: "1-2 months." },
    },
  },
  {
    slug: "bread-bakery",
    name: "Bread & bakery",
    defaultLocation: "pantry",
    avgPriceCents: 350,
    rules: {
      pantry: { days: 5, notes: "Fresh bakery bread goes stale/moldy sooner than packaged." },
      fridge: { days: 7, notes: "Slows mold but dries bread out." },
      freezer: { days: 90, notes: "3-5 months." },
    },
  },
  {
    slug: "leftovers",
    name: "Leftovers",
    defaultLocation: "fridge",
    avgPriceCents: 300,
    rules: {
      fridge: { days: 3, notes: "Cooked leftovers: 3-4 days." },
      freezer: { days: 60, notes: "2-3 months." },
    },
  },
  {
    slug: "frozen-foods",
    name: "Frozen foods",
    defaultLocation: "freezer",
    avgPriceCents: 500,
    rules: {
      freezer: { days: 180, notes: "Frozen meals and sides; check the pack." },
      fridge: { days: 2, notes: "Once thawed." },
    },
  },
  {
    slug: "canned-jarred",
    name: "Canned & jarred",
    defaultLocation: "pantry",
    avgPriceCents: 250,
    rules: {
      pantry: { days: 365, notes: "Unopened. High-acid (tomato, fruit) 12-18 months; low-acid 2-5 years." },
      fridge: { days: 4, notes: "Once opened: 3-4 days for most canned food." },
    },
  },
  {
    slug: "dry-goods",
    name: "Dry goods & grains",
    defaultLocation: "pantry",
    avgPriceCents: 300,
    rules: {
      pantry: { days: 180, notes: "Flour 3-8 months; rice and pasta 1-2 years; cereal 6-12 months." },
      freezer: { days: 365, notes: "Flour and grains, to keep longer or avoid pests." },
    },
  },
  {
    slug: "condiments-sauces",
    name: "Condiments & sauces",
    defaultLocation: "fridge",
    avgPriceCents: 350,
    rules: {
      fridge: { days: 30, notes: "Opened. Salsa and fresh sauces ~1 month; ketchup and mustard longer." },
      pantry: { days: 180, notes: "Unopened, shelf-stable bottles and jars." },
    },
  },
  {
    slug: "beverages",
    name: "Beverages",
    defaultLocation: "pantry",
    avgPriceCents: 300,
    rules: {
      pantry: { days: 180, notes: "Unopened, shelf-stable drinks and juice." },
      fridge: { days: 7, notes: "Opened juice and chilled drinks: 7-10 days." },
      freezer: { days: 240, notes: "Juice and concentrate." },
    },
  },
  {
    slug: "snacks",
    name: "Snacks",
    defaultLocation: "pantry",
    avgPriceCents: 350,
    rules: {
      pantry: { days: 30, notes: "Unopened chips ~2 months, crackers longer; opened 1-2 weeks." },
    },
  },
  {
    slug: "other",
    name: "Other",
    defaultLocation: "fridge",
    avgPriceCents: 300,
    rules: {
      fridge: { days: 3, notes: "Unknown item: cautious default." },
      freezer: { days: 90, notes: "Unknown item: cautious default." },
      pantry: { days: 30, notes: "Unknown item: cautious default." },
    },
  },
];

async function main() {
  // Session pooler (like drizzle-kit), falling back to the transaction pooler.
  const url = process.env.DIRECT_URL || process.env.DATABASE_URL;
  if (!url) {
    throw new Error("Missing DIRECT_URL (or DATABASE_URL). Set it in .env.local.");
  }

  const client = postgres(url, { prepare: false, max: 1 });
  const db = drizzle(client);

  try {
    const categoryRows: NewCategory[] = CATEGORIES.map((c, i) => ({
      slug: c.slug,
      name: c.name,
      defaultLocation: c.defaultLocation,
      avgPriceCents: c.avgPriceCents,
      sortOrder: (i + 1) * 10,
    }));
    const ruleRows = CATEGORIES.flatMap((c) =>
      Object.entries(c.rules).map(([location, rule]) => ({
        categorySlug: c.slug,
        location: location as StorageLocation,
        days: rule.days,
        source: SOURCE,
        notes: rule.notes ?? null,
      })),
    );

    await db.transaction(async (tx) => {
      await tx
        .insert(categories)
        .values(categoryRows)
        .onConflictDoUpdate({
          target: categories.slug,
          set: {
            name: sql`excluded.name`,
            defaultLocation: sql`excluded.default_location`,
            avgPriceCents: sql`excluded.avg_price_cents`,
            sortOrder: sql`excluded.sort_order`,
          },
        });

      await tx
        .insert(shelfLifeRules)
        .values(ruleRows)
        .onConflictDoUpdate({
          target: [shelfLifeRules.categorySlug, shelfLifeRules.location],
          set: {
            days: sql`excluded.days`,
            source: sql`excluded.source`,
            notes: sql`excluded.notes`,
          },
        });
    });

    console.log(`Seeded ${categoryRows.length} categories and ${ruleRows.length} shelf-life rules.`);
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
