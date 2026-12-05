// DEV ONLY: fake used / wasted history for trying out /insights.
//
//   npm run db:seed-insights -- --household <household-uuid> --yes
//   npm run db:seed-insights -- --household <household-uuid> --remove --yes
//
// Adds ~60 item_events spread over the last 10 weeks to ONE household (find
// its id in Drizzle Studio, `npm run db:studio`, households table). Every
// test event's item name starts with "[test] ", and --remove deletes exactly
// those, so real history is never touched. The events have no item
// (item_id null), so the inventory itself doesn't change.
//
// Never run it against production: it refuses when NODE_ENV is "production"
// or VERCEL_ENV is set, and needs --yes. Standalone script: its own
// connection, like seed.ts.

import { config } from "dotenv";
import { and, eq, like } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { households, itemEvents, type NewItemEvent } from "./schema";

config({ path: ".env.local", quiet: true });

const PREFIX = "[test] ";
const WEEKS = 10;

const FOODS: { name: string; category: string; location: "fridge" | "freezer" | "pantry"; price: number | null }[] = [
  { name: "Spinach", category: "leafy-greens", location: "fridge", price: 299 },
  { name: "Milk", category: "dairy", location: "fridge", price: 389 },
  { name: "Sourdough bread", category: "bread-bakery", location: "pantry", price: 549 },
  { name: "Strawberries", category: "fruit", location: "fridge", price: 499 },
  { name: "Chicken thighs", category: "meat-poultry", location: "fridge", price: 1199 },
  { name: "Greek yogurt", category: "dairy", location: "fridge", price: null },
  { name: "Bananas", category: "fruit", location: "pantry", price: null },
  { name: "Cheddar", category: "cheese", location: "fridge", price: 650 },
  { name: "Leftover curry", category: "leftovers", location: "fridge", price: null },
  { name: "Carrots", category: "vegetables", location: "fridge", price: 199 },
];

/** Small deterministic random numbers, so every run makes the same history. */
function random(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

function argValue(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
}

async function main() {
  if (process.env.NODE_ENV === "production" || process.env.VERCEL_ENV) {
    throw new Error("Refusing to run: this script is for development data only.");
  }
  const householdId = argValue("--household");
  if (!householdId || !/^[0-9a-f-]{36}$/i.test(householdId)) {
    throw new Error("Pass --household <household-uuid>.");
  }
  const remove = process.argv.includes("--remove");
  if (!process.argv.includes("--yes")) {
    throw new Error("Pass --yes to confirm (development database only).");
  }

  const url = process.env.DIRECT_URL || process.env.DATABASE_URL;
  if (!url) throw new Error("Missing DIRECT_URL (or DATABASE_URL). Set it in .env.local.");
  const client = postgres(url, { prepare: false, max: 1, max_pipeline: 1 }); // max_pipeline: see src/db/index.ts
  const db = drizzle(client);

  try {
    const [household] = await db
      .select({ name: households.name })
      .from(households)
      .where(eq(households.id, householdId));
    if (!household) throw new Error("No household with that id.");

    if (remove) {
      const deleted = await db
        .delete(itemEvents)
        .where(and(eq(itemEvents.householdId, householdId), like(itemEvents.itemName, `${PREFIX}%`)))
        .returning({ id: itemEvents.id });
      console.log(`Removed ${deleted.length} test events from "${household.name}".`);
      return;
    }

    const next = random(42);
    const now = Date.now();
    const rows: NewItemEvent[] = [];
    for (let week = 0; week < WEEKS; week += 1) {
      // Waste trends down over time; this week has a little.
      const wasteCount = Math.max(0, Math.round(4 - week * 0.35 + next() * 2 - 1));
      const useCount = 3 + Math.round(next() * 4);
      for (let i = 0; i < wasteCount + useCount; i += 1) {
        const food = FOODS[Math.floor(next() * FOODS.length)];
        const wasted = i < wasteCount;
        const partly = !wasted && next() < 0.3;
        const daysAgo = (WEEKS - 1 - week) * 7 + Math.floor(next() * 7);
        rows.push({
          householdId,
          itemId: null,
          userId: null,
          type: wasted ? "wasted" : partly ? "partly_used" : "used",
          itemName: `${PREFIX}${food.name}`,
          categorySlug: food.category,
          quantity: partly ? 0.5 : 1,
          unit: "item",
          location: food.location,
          priceCents: food.price === null ? null : partly ? Math.round(food.price / 2) : food.price,
          createdAt: new Date(now - daysAgo * 86_400_000 - Math.floor(next() * 12) * 3_600_000),
        });
      }
    }
    await db.insert(itemEvents).values(rows);
    console.log(`Added ${rows.length} test events to "${household.name}". Remove them with --remove.`);
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
