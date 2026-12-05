import "server-only";

import { and, asc, eq, inArray } from "drizzle-orm";

import { db } from "@/db";
import {
  fridgeScanDetections,
  fridgeScans,
  householdMembers,
  inventoryItems,
  type FridgeScan,
} from "@/db/schema";
import type { FridgeScanView } from "@/lib/fridge-scan";

// Fridge-scan data access for request code (pages, server actions). The jobs
// have their own helpers in fridge-scan-processing.ts.

/**
 * The scan, if it exists and the user is a member of ITS household;
 * otherwise null (a missing scan and someone else's look the same).
 */
export async function getFridgeScanForUser(userId: string, scanId: string): Promise<FridgeScan | null> {
  const [row] = await db
    .select({ scan: fridgeScans })
    .from(fridgeScans)
    .innerJoin(
      householdMembers,
      and(eq(householdMembers.householdId, fridgeScans.householdId), eq(householdMembers.userId, userId)),
    )
    .where(eq(fridgeScans.id, scanId))
    .limit(1);
  return row?.scan ?? null;
}

/**
 * What the scan page shows, for a scan the user may see (else null). "Didn't
 * see these" lists only items that are STILL active, in the scanned location
 * and in the scan's household (someone may have used them since), with their
 * current version for the confirm's version check.
 */
export async function getFridgeScanView(userId: string, scanId: string): Promise<FridgeScanView | null> {
  const scan = await getFridgeScanForUser(userId, scanId);
  if (!scan) return null;

  const rows =
    scan.status === "ready" || scan.status === "confirmed"
      ? await db
          .select()
          .from(fridgeScanDetections)
          .where(eq(fridgeScanDetections.scanId, scan.id))
          .orderBy(asc(fridgeScanDetections.sortOrder))
      : [];

  const removeRows = rows.filter((r) => r.suggestion === "remove" && r.matchedItemId);
  const removeIds = removeRows.map((r) => r.matchedItemId!);
  const current =
    removeIds.length === 0
      ? []
      : await db
          .select({
            id: inventoryItems.id,
            version: inventoryItems.version,
            name: inventoryItems.name,
            expiryDate: inventoryItems.expiryDate,
            status: inventoryItems.status,
            location: inventoryItems.location,
          })
          .from(inventoryItems)
          .where(and(eq(inventoryItems.householdId, scan.householdId), inArray(inventoryItems.id, removeIds)));
  const stillThere = new Map(
    current
      .filter((item) => item.status === "active" && item.location === scan.location)
      .map((item) => [item.id, item]),
  );

  const decided = rows.filter((r) => r.decision !== null);
  return {
    id: scan.id,
    status: scan.status,
    location: scan.location,
    error: scan.status === "failed" ? scan.error : null,
    createdAt: scan.createdAt.toISOString(),
    updatedAt: scan.updatedAt.toISOString(),
    add: rows
      .filter((r) => r.suggestion === "add")
      .map((r) => ({
        id: r.id,
        name: r.name,
        categorySlug: r.categorySlug,
        quantity: r.estimatedQuantity,
        unit: r.unit,
        confidence: r.confidence ?? 0,
      })),
    remove: removeRows.flatMap((r) => {
      const item = stillThere.get(r.matchedItemId!);
      return item
        ? [{ id: r.id, itemId: item.id, version: item.version, name: item.name, expiryDate: item.expiryDate }]
        : [];
    }),
    keep: rows.filter((r) => r.suggestion === "keep").map((r) => ({ id: r.id, name: r.name })),
    trackedCount: rows.filter((r) => r.suggestion !== "add").length,
    result:
      scan.status === "confirmed"
        ? {
            added: decided.filter((r) => r.decision === "added").length,
            used: decided.filter((r) => r.decision === "used").length,
            wasted: decided.filter((r) => r.decision === "wasted").length,
          }
        : null,
  };
}
