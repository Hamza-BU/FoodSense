import "server-only";

import { and, eq, gt, gte, inArray, ne, sql } from "drizzle-orm";

import { db } from "@/db";
import {
  householdShelfLife,
  households,
  inventoryItems,
  itemEvents,
  profiles,
  shelfLifeRules,
  type StorageLocation,
} from "@/db/schema";
import {
  adaptShelfLifeDays,
  LOOKBACK_DAYS,
  observationsFromEvents,
  type FinishedItemEvent,
} from "@/lib/adaptive-expiry";
import { resolveShelfLifeDays, type CategoryShelfLife } from "@/lib/expiry";

// Job-side half of adaptive expiry (the background job in
// src/inngest/functions/shelf-life.ts). Everything is read from the
// database; the event only says which (household, category, location) to
// recompute.

export type ShelfLifeTarget = {
  householdId: string;
  categorySlug: string;
  location: StorageLocation;
};

export type RecomputeResult =
  | { status: "skipped"; reason: "no-household" | "no-rule" }
  | { status: "base"; baseDays: number; sampleCount: number }
  | { status: "learned"; days: number; baseDays: number; sampleCount: number };

/** Most events read per recompute (the pure code keeps one per item, max 20). */
const EVENT_LIMIT = 100;

/**
 * Recomputes one household's learned shelf life for a category + location
 * from its used/wasted events of the last LOOKBACK_DAYS (and since any
 * reset), and stores it: upserted when it differs from the base rule;
 * otherwise deleted, or, if it remembers a reset, set back to the base rule.
 */
export async function recomputeShelfLife(target: ShelfLifeTarget): Promise<RecomputeResult> {
  const { householdId, categorySlug, location } = target;

  const [household] = await db
    .select({ id: households.id, resetAt: households.shelfLifeResetAt })
    .from(households)
    .where(eq(households.id, householdId))
    .limit(1);
  if (!household) return { status: "skipped", reason: "no-household" };

  const rowWhere = and(
    eq(householdShelfLife.householdId, householdId),
    eq(householdShelfLife.categorySlug, categorySlug),
    eq(householdShelfLife.location, location),
  );
  const [existing] = await db
    .select({ resetAt: householdShelfLife.resetAt })
    .from(householdShelfLife)
    .where(rowWhere)
    .limit(1);

  // Only events after the lookback start and after any reset count.
  const lookbackStart = new Date(Date.now() - LOOKBACK_DAYS * 24 * 60 * 60 * 1000);
  const since = [lookbackStart, household.resetAt, existing?.resetAt ?? null]
    .filter((d): d is Date => d instanceof Date)
    .reduce((a, b) => (a > b ? a : b));

  const ruleRows = await db
    .select({ location: shelfLifeRules.location, days: shelfLifeRules.days })
    .from(shelfLifeRules)
    .where(eq(shelfLifeRules.categorySlug, categorySlug));
  const rules: CategoryShelfLife = {};
  for (const row of ruleRows) rules[row.location] = row.days;
  const base = resolveShelfLifeDays({ categorySlug, location, rules });

  const removeRow = () => db.delete(householdShelfLife).where(rowWhere);

  // Only real rules are adapted (not the fallbacks for unsuitable locations).
  if (base.basis !== "rule") {
    await removeRow();
    return { status: "skipped", reason: "no-rule" };
  }

  // One row per used/wasted event of this household, category and location,
  // newest first, with the item's added time, whether it ever moved, and the
  // acting user's timezone (for local dates). Deleted items (item_id null)
  // don't count: delete is for mistakes. Undone actions have no event.
  const moved = sql<boolean>`exists (
    select 1 from ${itemEvents} as m
    where m.item_id = ${itemEvents.itemId} and m.type = 'moved'
  )`;
  const rows = await db
    .select({
      itemId: itemEvents.itemId,
      type: itemEvents.type,
      at: itemEvents.createdAt,
      addedAt: inventoryItems.createdAt,
      timeZone: profiles.timezone,
      purchaseDate: itemEvents.purchaseDate,
      expiryDate: itemEvents.expiryDate,
      expirySource: itemEvents.expirySource,
      predictedDays: itemEvents.predictedDays,
      moved,
    })
    .from(itemEvents)
    .innerJoin(
      inventoryItems,
      and(eq(inventoryItems.id, itemEvents.itemId), eq(inventoryItems.householdId, householdId)),
    )
    .leftJoin(profiles, eq(profiles.id, itemEvents.userId))
    .where(
      and(
        eq(itemEvents.householdId, householdId),
        eq(itemEvents.categorySlug, categorySlug),
        eq(itemEvents.location, location),
        inArray(itemEvents.type, ["used", "wasted"]),
        gt(itemEvents.createdAt, since),
      ),
    )
    .orderBy(sql`${itemEvents.createdAt} desc`)
    .limit(EVENT_LIMIT);

  const events: FinishedItemEvent[] = rows.map((row) => ({
    itemId: row.itemId!,
    type: row.type as "used" | "wasted",
    at: row.at,
    addedAt: row.addedAt,
    timeZone: row.timeZone ?? "UTC",
    purchaseDate: row.purchaseDate,
    expiryDate: row.expiryDate,
    expirySource: row.expirySource,
    predictedDays: row.predictedDays,
    moved: Boolean(row.moved),
  }));

  const observations = observationsFromEvents(events, base.days);
  const adapted = adaptShelfLifeDays({ baseDays: base.days, location, observations });

  if (!adapted.changed) {
    if (existing?.resetAt) {
      // Keep the row (it remembers the reset), back at the base rule.
      await db
        .update(householdShelfLife)
        .set({ days: base.days, baseDays: base.days, sampleCount: adapted.sampleCount })
        .where(rowWhere);
    } else {
      await removeRow();
    }
    return { status: "base", baseDays: base.days, sampleCount: adapted.sampleCount };
  }

  await db
    .insert(householdShelfLife)
    .values({
      householdId,
      categorySlug,
      location,
      days: adapted.days,
      baseDays: base.days,
      sampleCount: adapted.sampleCount,
    })
    .onConflictDoUpdate({
      target: [
        householdShelfLife.householdId,
        householdShelfLife.categorySlug,
        householdShelfLife.location,
      ],
      set: {
        days: adapted.days,
        baseDays: base.days,
        sampleCount: adapted.sampleCount,
        updatedAt: new Date(),
      },
    });
  return {
    status: "learned",
    days: adapted.days,
    baseDays: base.days,
    sampleCount: adapted.sampleCount,
  };
}

/**
 * Every (household, category, location) with a used or wasted event since
 * `since`, for the nightly safety-net run. The freezer is never adapted.
 */
export async function findRecentShelfLifeTargets(since: Date): Promise<ShelfLifeTarget[]> {
  return db
    .selectDistinct({
      householdId: itemEvents.householdId,
      categorySlug: itemEvents.categorySlug,
      location: itemEvents.location,
    })
    .from(itemEvents)
    .where(
      and(
        inArray(itemEvents.type, ["used", "wasted"]),
        gte(itemEvents.createdAt, since),
        ne(itemEvents.location, "freezer"),
      ),
    );
}
