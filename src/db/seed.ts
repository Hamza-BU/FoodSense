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
  pluCodes,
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
    // Pasta, rice, grains, pulses and breakfast cereals. (Flour and sugar are in Baking.)
    name: "Pasta, rice & cereals",
    defaultLocation: "pantry",
    avgPriceCents: 300,
    rules: {
      pantry: { days: 180, notes: "Rice and pasta 1-2 years; breakfast cereal 6-12 months; whole grains less." },
      freezer: { days: 365, notes: "Grains, to keep longer or avoid pests." },
    },
  },
  {
    slug: "condiments-sauces",
    // Also spreads: peanut butter, jam, honey. (Oils, vinegars and spices have their own.)
    name: "Sauces & spreads",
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
    // Also nuts, seeds and dried fruit.
    name: "Snacks & nuts",
    defaultLocation: "pantry",
    avgPriceCents: 350,
    rules: {
      pantry: { days: 30, notes: "Unopened chips ~2 months, crackers longer; opened 1-2 weeks." },
    },
  },
  {
    slug: "oils-vinegars",
    name: "Oils & vinegars",
    defaultLocation: "pantry",
    avgPriceCents: 700,
    rules: {
      pantry: {
        days: 180,
        notes: "Cooking and olive oils ~6 months unopened, 1-3 months opened; vinegar keeps ~2 years.",
      },
    },
  },
  {
    slug: "baking",
    name: "Baking",
    defaultLocation: "pantry",
    avgPriceCents: 300,
    rules: {
      pantry: {
        days: 180,
        notes: "White flour 6-8 months, whole-wheat less; baking powder/soda ~6 months once opened; sugar keeps.",
      },
      fridge: { days: 90, notes: "Opened yeast, whole-wheat flour, nut flours." },
      freezer: { days: 365, notes: "Flour and yeast keep longest frozen." },
    },
  },
  {
    slug: "spices-herbs",
    name: "Spices & herbs",
    defaultLocation: "pantry",
    avgPriceCents: 400,
    rules: {
      pantry: {
        days: 365,
        notes: "Dried: ground spices 2-3 years, dried herbs 1-3 years (flavour fades); salt keeps; stock cubes ~1 year.",
      },
    },
  },
  {
    // Must stay last in this list: sort_order follows the list order.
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

// Common produce PLU codes (the number on fruit/vegetable stickers), from the
// IFPS PLU list. Only codes we're confident about; users can name others in
// the app. Organic = "9" + code, handled in code (not stored separately).
// location: set only where the produce belongs somewhere other than its
// category's default (e.g. bananas and onions on the counter = pantry).
type PluSeed = {
  code: string;
  name: string;
  category: "fruit" | "vegetables" | "leafy-greens";
  location?: StorageLocation;
};

const PLU_CODES: PluSeed[] = [
  // Fruit
  { code: "4011", name: "Bananas", category: "fruit", location: "pantry" },
  { code: "4012", name: "Navel oranges (large)", category: "fruit" },
  { code: "4033", name: "Lemons (small)", category: "fruit" },
  { code: "4053", name: "Lemons", category: "fruit" },
  { code: "4048", name: "Limes", category: "fruit" },
  { code: "4450", name: "Clementines", category: "fruit" },
  { code: "4046", name: "Hass avocados (small)", category: "fruit", location: "pantry" },
  { code: "4225", name: "Hass avocados (large)", category: "fruit", location: "pantry" },
  { code: "4015", name: "Red Delicious apples (small)", category: "fruit" },
  { code: "4016", name: "Red Delicious apples (large)", category: "fruit" },
  { code: "4020", name: "Golden Delicious apples (large)", category: "fruit" },
  { code: "4021", name: "Golden Delicious apples (small)", category: "fruit" },
  { code: "4017", name: "Granny Smith apples (large)", category: "fruit" },
  { code: "4139", name: "Granny Smith apples (small)", category: "fruit" },
  { code: "4133", name: "Gala apples (small)", category: "fruit" },
  { code: "4135", name: "Gala apples (large)", category: "fruit" },
  { code: "4129", name: "Fuji apples (small)", category: "fruit" },
  { code: "4131", name: "Fuji apples (large)", category: "fruit" },
  { code: "4128", name: "Pink Lady apples (small)", category: "fruit" },
  { code: "4130", name: "Pink Lady apples (large)", category: "fruit" },
  { code: "3283", name: "Honeycrisp apples", category: "fruit" },
  { code: "4409", name: "Bartlett pears", category: "fruit" },
  { code: "4022", name: "Green seedless grapes", category: "fruit" },
  { code: "4023", name: "Red seedless grapes", category: "fruit" },
  { code: "4030", name: "Kiwifruit", category: "fruit" },
  { code: "4045", name: "Cherries", category: "fruit" },
  { code: "4430", name: "Pineapple", category: "fruit", location: "pantry" },
  { code: "4050", name: "Cantaloupe", category: "fruit", location: "pantry" },
  { code: "4034", name: "Honeydew melon", category: "fruit", location: "pantry" },
  { code: "4031", name: "Watermelon", category: "fruit", location: "pantry" },
  { code: "4261", name: "Coconut", category: "fruit", location: "pantry" },
  // Vegetables
  { code: "4060", name: "Broccoli", category: "vegetables" },
  { code: "3082", name: "Broccoli crowns", category: "vegetables" },
  { code: "4079", name: "Cauliflower", category: "vegetables" },
  { code: "4062", name: "Cucumbers", category: "vegetables" },
  { code: "4065", name: "Green bell peppers", category: "vegetables" },
  { code: "4088", name: "Red bell peppers", category: "vegetables" },
  { code: "4693", name: "Jalapeño peppers", category: "vegetables" },
  { code: "4067", name: "Zucchini", category: "vegetables" },
  { code: "4081", name: "Eggplant", category: "vegetables" },
  { code: "4069", name: "Green cabbage", category: "vegetables" },
  { code: "4554", name: "Red cabbage", category: "vegetables" },
  { code: "4070", name: "Celery", category: "vegetables" },
  { code: "4562", name: "Carrots", category: "vegetables" },
  { code: "4080", name: "Asparagus", category: "vegetables" },
  { code: "4550", name: "Brussels sprouts", category: "vegetables" },
  { code: "4612", name: "Ginger root", category: "vegetables" },
  { code: "4068", name: "Green onions", category: "vegetables" },
  { code: "4072", name: "Russet potatoes", category: "vegetables", location: "pantry" },
  { code: "4073", name: "Red potatoes", category: "vegetables", location: "pantry" },
  { code: "4082", name: "Red onions", category: "vegetables", location: "pantry" },
  { code: "4093", name: "Yellow onions", category: "vegetables", location: "pantry" },
  { code: "4608", name: "Garlic", category: "vegetables", location: "pantry" },
  { code: "4664", name: "Tomatoes on the vine", category: "vegetables", location: "pantry" },
  { code: "4087", name: "Roma tomatoes", category: "vegetables", location: "pantry" },
  // Leafy greens
  { code: "4061", name: "Iceberg lettuce", category: "leafy-greens" },
  { code: "4640", name: "Romaine lettuce", category: "leafy-greens" },
  { code: "4076", name: "Green leaf lettuce", category: "leafy-greens" },
  { code: "4075", name: "Red leaf lettuce", category: "leafy-greens" },
  { code: "4090", name: "Spinach", category: "leafy-greens" },
  { code: "4889", name: "Cilantro", category: "leafy-greens" },
];

async function main() {
  // Session pooler (like drizzle-kit), falling back to the transaction pooler.
  const url = process.env.DIRECT_URL || process.env.DATABASE_URL;
  if (!url) {
    throw new Error("Missing DIRECT_URL (or DATABASE_URL). Set it in .env.local.");
  }

  const client = postgres(url, { prepare: false, max: 1, max_pipeline: 1 }); // max_pipeline: see src/db/index.ts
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

    const pluRows = PLU_CODES.map((p) => ({
      code: p.code,
      name: p.name,
      categorySlug: p.category,
      defaultLocation: p.location ?? null,
      source: "seed" as const,
    }));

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

      // After categories (plu_codes references them). The official list wins:
      // a seed row replaces a user-named row for the same code.
      await tx
        .insert(pluCodes)
        .values(pluRows)
        .onConflictDoUpdate({
          target: pluCodes.code,
          set: {
            name: sql`excluded.name`,
            categorySlug: sql`excluded.category_slug`,
            defaultLocation: sql`excluded.default_location`,
            source: sql`excluded.source`,
            createdBy: sql`null`,
          },
        });
    });

    console.log(
      `Seeded ${categoryRows.length} categories, ${ruleRows.length} shelf-life rules and ${pluRows.length} produce codes.`,
    );
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
