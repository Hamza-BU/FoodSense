// DEV ONLY: fake finished items for trying out adaptive expiry.
//
//   npm run db:seed-shelf-life -- --household <uuid> --category fruit --location fridge --days 3 --yes
//   npm run db:seed-shelf-life -- --household <uuid> --category fruit --location fridge --days 9 --kind used --yes
//   npm run db:seed-shelf-life -- --household <uuid> --remove --yes
//
// Adds --count (default 5) items of one category to ONE household, already
// finished: bought --days days before they were wasted (default) or used
// (--kind used: counts only when --days is past the predicted date). Each gets
// its "added" and "wasted"/"used" item_events with the dates adaptive expiry
// learns from, spread over the last few weeks. Then trigger the job (the
// script prints the event to send from the Inngest dev server).
//
// Every test item's name starts with "[test] ", and --remove deletes exactly
// those items and their events (also the /insights test events, which use the
// same prefix), so real food and history are never touched.
//
// Never run it against production: it refuses when NODE_ENV is "production"
// or VERCEL_ENV is set, and needs --yes. Standalone script: its own
// connection, like seed.ts.

import { config } from "dotenv";
import { and, eq, like } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { addDays, today } from "../lib/expiry";
import { categories, households, inventoryItems, itemEvents, shelfLifeRules } from "./schema";

config({ path: ".env.local", quiet: true });

const PREFIX = "[test] ";
const LOCATIONS = ["fridge", "freezer", "pantry"] as const;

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
  if (!process.argv.includes("--yes")) {
    throw new Error("Pass --yes to confirm (development database only).");
  }
  const remove = process.argv.includes("--remove");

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
      await db.transaction(async (tx) => {
        const events = await tx
          .delete(itemEvents)
          .where(and(eq(itemEvents.householdId, householdId), like(itemEvents.itemName, `${PREFIX}%`)))
          .returning({ id: itemEvents.id });
        const items = await tx
          .delete(inventoryItems)
          .where(and(eq(inventoryItems.householdId, householdId), like(inventoryItems.name, `${PREFIX}%`)))
          .returning({ id: inventoryItems.id });
        console.log(
          `Removed ${items.length} test items and ${events.length} test events from "${household.name}".`,
        );
      });
      console.log("Run the job again for each category you seeded to update what was learned.");
      return;
    }

    const categorySlug = argValue("--category");
    const location = argValue("--location") as (typeof LOCATIONS)[number] | undefined;
    const days = Number(argValue("--days"));
    const kind = argValue("--kind") ?? "wasted";
    const count = Number(argValue("--count") ?? 5);
    if (!categorySlug) throw new Error("Pass --category <slug>, e.g. fruit.");
    if (!location || !LOCATIONS.includes(location)) throw new Error("Pass --location fridge|pantry|freezer.");
    if (!Number.isInteger(days) || days < 1 || days > 60) throw new Error("Pass --days <1-60>.");
    if (kind !== "wasted" && kind !== "used") throw new Error("--kind must be wasted or used.");
    if (!Number.isInteger(count) || count < 1 || count > 20) throw new Error("--count must be 1-20.");

    const [category] = await db
      .select({ name: categories.name })
      .from(categories)
      .where(eq(categories.slug, categorySlug));
    if (!category) throw new Error(`No category "${categorySlug}".`);
    const [rule] = await db
      .select({ days: shelfLifeRules.days })
      .from(shelfLifeRules)
      .where(and(eq(shelfLifeRules.categorySlug, categorySlug), eq(shelfLifeRules.location, location)));
    if (!rule) throw new Error(`No ${location} rule for ${categorySlug}: only rules are adapted.`);

    const todayUtc = today("UTC");
    const noon = (date: string) => new Date(`${date}T12:00:00Z`);
    for (let i = 0; i < count; i += 1) {
      // Finished 1, 3, 5… days ago, so they're all recent and in order.
      const finished = addDays(todayUtc, -(1 + i * 2));
      const purchaseDate = addDays(finished, -days);
      const expiryDate = addDays(purchaseDate, rule.days);
      const snapshot = {
        itemName: `${PREFIX}${category.name}`,
        categorySlug,
        quantity: 1,
        unit: "item" as const,
        location,
        priceCents: null,
        purchaseDate,
        expiryDate,
        expirySource: "predicted" as const,
        predictedDays: rule.days,
      };
      await db.transaction(async (tx) => {
        const [item] = await tx
          .insert(inventoryItems)
          .values({
            householdId,
            name: snapshot.itemName,
            categorySlug,
            quantity: 1,
            unit: "item",
            location,
            purchaseDate,
            expiryDate,
            expirySource: "predicted",
            predictedDays: rule.days,
            status: kind === "wasted" ? "wasted" : "used",
            createdAt: noon(purchaseDate),
          })
          .returning({ id: inventoryItems.id });
        await tx.insert(itemEvents).values([
          { householdId, itemId: item.id, type: "added", ...snapshot, createdAt: noon(purchaseDate) },
          {
            householdId,
            itemId: item.id,
            type: kind === "wasted" ? "wasted" : "used",
            ...snapshot,
            createdAt: noon(finished),
          },
        ]);
      });
    }

    console.log(
      `Added ${count} ${kind} "${category.name}" items (${location}, ${days} days after purchase; rule ${rule.days}) to "${household.name}".`,
    );
    console.log("Now send this event from the Inngest dev server (http://localhost:8288 → Send event):");
    console.log(
      JSON.stringify(
        { name: "foodsense/shelf-life.observe", data: { householdId, categorySlug, location } },
        null,
        2,
      ),
    );
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
