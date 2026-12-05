import "server-only";

import { and, asc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";

import { db } from "@/db";
import {
  categories,
  fridgeScanDetections,
  fridgeScans,
  inventoryItems,
  type StorageLocation,
} from "@/db/schema";
import type { FridgeCategory } from "@/lib/fridge-ai";
import type { FridgeReading } from "@/lib/fridge-ai/normalize";
import { MAX_TRACKED_HINTS } from "@/lib/fridge-ai/prompt";
import {
  FRIDGE_SCANS_BUCKET,
  fridgeScanFailureMessage,
  matchDetections,
  UNCONFIRMED_PHOTO_HOURS,
  type FridgeScanFailure,
} from "@/lib/fridge-scan";
import { createAdminClient } from "@/lib/supabase/admin";

// Helpers for the fridge-scan background jobs. The jobs have no user: they
// work only on the scan id from the event and use the household_id /
// storage_path / location stored on that row. `db` bypasses RLS and the admin
// Storage client is for jobs only.

/** uploaded (or, on a retry, processing) → processing. Null if there's nothing to do. */
export async function startScanProcessing(
  scanId: string,
): Promise<{ storagePath: string; householdId: string; location: StorageLocation } | null> {
  const [row] = await db
    .update(fridgeScans)
    .set({ status: "processing", error: null })
    .where(and(eq(fridgeScans.id, scanId), inArray(fridgeScans.status, ["uploaded", "processing"])))
    .returning({
      storagePath: fridgeScans.storagePath,
      householdId: fridgeScans.householdId,
      location: fridgeScans.location,
    });
  if (!row) return null;
  // Defence in depth: the path must be inside the row's own household folder.
  if (!row.storagePath.startsWith(`${row.householdId}/`)) {
    throw new Error("Fridge scan storage path doesn't match its household.");
  }
  return row;
}

/** Downloads the photo with the admin client. Null if it isn't there. */
export async function downloadScanImage(storagePath: string): Promise<Uint8Array | null> {
  const admin = createAdminClient();
  const { data, error } = await admin.storage.from(FRIDGE_SCANS_BUCKET).download(storagePath);
  if (error || !data) {
    const status = (error as { status?: number } | null)?.status;
    if (status === 400 || status === 404) return null;
    throw new Error(`Couldn't download the fridge photo (${status ?? "unknown"}).`);
  }
  return new Uint8Array(await data.arrayBuffer());
}

export async function getScanCategories(): Promise<FridgeCategory[]> {
  return db
    .select({ slug: categories.slug, name: categories.name })
    .from(categories)
    .orderBy(asc(categories.sortOrder), asc(categories.name));
}

/**
 * Names of the household's ACTIVE items in the scanned location (prompt hints,
 * so a seen item gets the name the household uses). Household and location
 * come from the scan row, never the event.
 */
export async function getTrackedNames(householdId: string, location: StorageLocation): Promise<string[]> {
  const rows = await db
    .selectDistinct({ name: inventoryItems.name })
    .from(inventoryItems)
    .where(
      and(
        eq(inventoryItems.householdId, householdId),
        eq(inventoryItems.status, "active"),
        eq(inventoryItems.location, location),
      ),
    )
    .orderBy(asc(inventoryItems.name))
    .limit(MAX_TRACKED_HINTS);
  return rows.map((r) => r.name);
}

/**
 * Matches the detections against the household's ACTIVE items in the scanned
 * location and saves the suggestions, marking the scan `ready`, in one
 * transaction. Only while the scan is still `processing` (a retried step
 * saves once). Rows: one "add" per unmatched detection; one "keep" per
 * tracked item that was seen; one "remove" per tracked item that wasn't.
 */
export async function saveScanResult(
  scanId: string,
  householdId: string,
  location: StorageLocation,
  reading: FridgeReading,
  meta: { model: string; parseMs: number },
): Promise<{ saved: boolean; add: number; keep: number; remove: number }> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(fridgeScans)
      .set({ status: "ready", model: meta.model, parseMs: meta.parseMs, error: null })
      .where(
        and(
          eq(fridgeScans.id, scanId),
          eq(fridgeScans.householdId, householdId),
          eq(fridgeScans.status, "processing"),
        ),
      )
      .returning({ id: fridgeScans.id });
    if (!row) return { saved: false, add: 0, keep: 0, remove: 0 };

    const items = await tx
      .select({
        id: inventoryItems.id,
        name: inventoryItems.name,
        categorySlug: inventoryItems.categorySlug,
        location: inventoryItems.location,
        status: inventoryItems.status,
        expiryDate: inventoryItems.expiryDate,
      })
      .from(inventoryItems)
      .where(
        and(
          eq(inventoryItems.householdId, householdId),
          eq(inventoryItems.status, "active"),
          eq(inventoryItems.location, location),
        ),
      );
    const byId = new Map(items.map((item) => [item.id, item]));
    const match = matchDetections(reading.detections, items, location);

    let order = 0;
    const rows: (typeof fridgeScanDetections.$inferInsert)[] = [
      ...match.add.map((d) => ({
        scanId,
        name: d.name,
        categorySlug: d.categorySlug,
        estimatedQuantity: d.quantity,
        unit: d.unit,
        confidence: d.confidence,
        suggestion: "add" as const,
        sortOrder: order++,
      })),
      ...match.keep.flatMap(({ detection, itemIds }) =>
        itemIds.map((itemId) => {
          const item = byId.get(itemId)!;
          return {
            scanId,
            name: item.name,
            categorySlug: item.categorySlug,
            confidence: detection.confidence,
            matchedItemId: item.id,
            suggestion: "keep" as const,
            sortOrder: order++,
          };
        }),
      ),
      ...match.remove.map((item) => ({
        scanId,
        name: item.name,
        categorySlug: item.categorySlug,
        matchedItemId: item.id,
        suggestion: "remove" as const,
        sortOrder: order++,
      })),
    ];
    await tx.delete(fridgeScanDetections).where(eq(fridgeScanDetections.scanId, scanId));
    if (rows.length > 0) await tx.insert(fridgeScanDetections).values(rows);

    return {
      saved: true,
      add: match.add.length,
      keep: rows.filter((r) => r.suggestion === "keep").length,
      remove: match.remove.length,
    };
  });
}

/** Marks the scan failed with a friendly message (never raw error text). */
export async function markScanFailed(scanId: string, failure: FridgeScanFailure) {
  await db
    .update(fridgeScans)
    .set({ status: "failed", error: fridgeScanFailureMessage(failure) })
    .where(and(eq(fridgeScans.id, scanId), inArray(fridgeScans.status, ["uploaded", "processing"])));
}

// ------------------------------------------------------- photo deletion
//
// The photo is only needed while the scan is read and reviewed: it's deleted
// after confirm or cancel (fridge-scan/finished), and the hourly cleanup
// deletes unconfirmed photos older than UNCONFIRMED_PHOTO_HOURS. The rows
// (food names and categories) stay.

type PhotoRow = { id: string; householdId: string; storagePath: string };

export async function deleteScanPhotos(rows: PhotoRow[]): Promise<number> {
  const safe = rows.filter((r) => r.storagePath.startsWith(`${r.householdId}/`));
  if (safe.length === 0) return 0;
  const admin = createAdminClient();
  const { error } = await admin.storage
    .from(FRIDGE_SCANS_BUCKET)
    .remove(safe.map((r) => r.storagePath));
  // A photo that's already gone isn't an error (remove() skips missing files).
  if (error) throw new Error(`Couldn't delete fridge photos (${error.message}).`);
  await db
    .update(fridgeScans)
    .set({ imageDeletedAt: new Date() })
    .where(inArray(fridgeScans.id, safe.map((r) => r.id)));
  return safe.length;
}

/** After a confirm or cancel: that scan's photo (only if it's finished). */
export async function deleteFinishedScanPhoto(scanId: string): Promise<boolean> {
  const rows = await db
    .select({ id: fridgeScans.id, householdId: fridgeScans.householdId, storagePath: fridgeScans.storagePath })
    .from(fridgeScans)
    .where(
      and(
        eq(fridgeScans.id, scanId),
        inArray(fridgeScans.status, ["confirmed", "cancelled"]),
        isNull(fridgeScans.imageDeletedAt),
      ),
    );
  return (await deleteScanPhotos(rows)) > 0;
}

/**
 * Photos the hourly cleanup deletes: every scan not confirmed or cancelled
 * after UNCONFIRMED_PHOTO_HOURS (any state, including abandoned uploads),
 * plus finished scans whose photo is somehow still there.
 */
export async function findStaleScanPhotos(limit: number): Promise<PhotoRow[]> {
  return db
    .select({ id: fridgeScans.id, householdId: fridgeScans.householdId, storagePath: fridgeScans.storagePath })
    .from(fridgeScans)
    .where(
      and(
        isNull(fridgeScans.imageDeletedAt),
        or(
          and(
            inArray(fridgeScans.status, ["uploading", "uploaded", "processing", "ready", "failed"]),
            // A constant, not user input.
            lt(fridgeScans.createdAt, sql.raw(`now() - interval '${UNCONFIRMED_PHOTO_HOURS} hours'`)),
          ),
          inArray(fridgeScans.status, ["confirmed", "cancelled"]),
        ),
      ),
    )
    .orderBy(asc(fridgeScans.createdAt))
    .limit(limit);
}
