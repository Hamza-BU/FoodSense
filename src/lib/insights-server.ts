import "server-only";

import { and, eq, gte, inArray, sql } from "drizzle-orm";

import { db } from "@/db";
import { categories, itemEvents } from "@/db/schema";
import type { CalendarDate } from "@/lib/expiry";
import {
  buildInsights,
  rangeQueryStart,
  type InsightEvent,
  type InsightRange,
  type Insights,
} from "@/lib/insights";

// Data for /insights. Callers pass a household id from
// requireActiveHousehold() (membership verified), never one from the client.

const INSIGHT_TYPES = ["used", "partly_used", "wasted"] as const;

/**
 * The household's used / partly_used / wasted events since the range start
 * (null = all time), with the category's name and average price, and, for
 * events without a price, the item's starting quantity (from its "added"
 * event) to scale that average. Uses item_events_household_type_created_idx.
 */
async function loadEvents(householdId: string, since: Date | null): Promise<InsightEvent[]> {
  const rows = await db
    .select({
      id: itemEvents.id,
      itemId: itemEvents.itemId,
      type: itemEvents.type,
      itemName: itemEvents.itemName,
      categorySlug: itemEvents.categorySlug,
      categoryName: categories.name,
      quantity: itemEvents.quantity,
      priceCents: itemEvents.priceCents,
      categoryAvgPriceCents: categories.avgPriceCents,
      // Only looked up when the event has no price of its own.
      // (Inner FROM is aliased "added"; "item_events" in it is the outer row.)
      addedQuantity: sql<string | null>`case when ${itemEvents.priceCents} is null then (
        select added.quantity from ${itemEvents} as added
        where added.item_id = ${itemEvents.itemId} and added.type = 'added'
        order by added.created_at limit 1
      ) end`,
      createdAt: itemEvents.createdAt,
    })
    .from(itemEvents)
    .leftJoin(categories, eq(categories.slug, itemEvents.categorySlug))
    .where(
      and(
        eq(itemEvents.householdId, householdId),
        inArray(itemEvents.type, [...INSIGHT_TYPES]),
        since ? gte(itemEvents.createdAt, since) : undefined,
      ),
    );

  return rows.flatMap((row) => {
    if (row.type !== "used" && row.type !== "partly_used" && row.type !== "wasted") return [];
    // A raw sql column comes back as text (numeric), not through Drizzle's mapping.
    const addedQuantity = row.addedQuantity === null ? null : Number(row.addedQuantity);
    return [
      {
        ...row,
        type: row.type,
        addedQuantity: Number.isFinite(addedQuantity) ? addedQuantity : null,
      },
    ];
  });
}

/** Whether the household has ever marked anything used or wasted. */
async function hasAnyEvents(householdId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: itemEvents.id })
    .from(itemEvents)
    .where(and(eq(itemEvents.householdId, householdId), inArray(itemEvents.type, [...INSIGHT_TYPES])))
    .limit(1);
  return row !== undefined;
}

/**
 * The dashboard for a membership-verified household. null = nothing has ever
 * been marked used or wasted (the page shows its empty state).
 */
export async function getInsights({
  householdId,
  range,
  today,
  timeZone,
}: {
  householdId: string;
  range: InsightRange;
  today: CalendarDate;
  timeZone: string;
}): Promise<Insights | null> {
  const events = await loadEvents(householdId, rangeQueryStart(range, today));
  if (events.length === 0 && (range === "all" || !(await hasAnyEvents(householdId)))) return null;
  return buildInsights({ events, today, timeZone, range });
}
