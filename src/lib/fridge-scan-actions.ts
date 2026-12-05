"use server";

import { randomUUID } from "node:crypto";

import { and, count, eq, gt, inArray, lt, or, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { db } from "@/db";
import {
  categories,
  fridgeScanDetections,
  fridgeScans,
  inventoryItems,
  itemEvents,
  storageLocation,
  type InventoryItem,
} from "@/db/schema";
import { inngest } from "@/inngest/client";
import { fridgeScanFinished, fridgeScanUploaded } from "@/inngest/events";
import { resolveHouseholdDays } from "@/lib/adaptive-expiry";
import { requireUser } from "@/lib/auth";
import { addDays, predictExpiryDate, today } from "@/lib/expiry";
import { getHouseholdShelfLife } from "@/lib/expiry-server";
import {
  confirmFridgeScanSchema,
  confirmSummary,
  FRIDGE_SCANS_BUCKET,
  FRIDGE_SCANS_PER_DAY,
  fridgeScanFailureMessage,
  fridgeScanStoragePath,
  STUCK_SCAN_MS,
  type ConfirmFridgeScanInput,
  type FridgeScanView,
} from "@/lib/fridge-scan";
import { getFridgeScanForUser, getFridgeScanView } from "@/lib/fridge-scan-server";
import { requireActiveHousehold } from "@/lib/household";
import { deleteItemVersioned, VersionConflictError } from "@/lib/item-access";
import { eventSnapshot } from "@/lib/item-math";
import {
  applyItemUse,
  applyItemWaste,
  undoInTx,
  undoTokenSchema,
  UNDO_WINDOW_MINUTES,
  type UndoToken,
} from "@/lib/item-use";
import { requestShelfLifeUpdate } from "@/lib/shelf-life-events";
import { createClient } from "@/lib/supabase/server";

// Fridge scans (src/lib/fridge-scan.ts). Every action gets the user from the
// session (requireUser), validates input with zod, and checks membership of
// the scan's OWN household (getFridgeScanForUser) or the active household.
// Storage is accessed only with the USER's client; the admin client is for
// the background jobs.

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const scanRef = z.object({ scanId: z.uuid({ error: "Invalid scan." }) });

function revalidateFood() {
  revalidatePath("/inventory");
  revalidatePath("/recipes", "layout");
}

/** Sends fridge-scan/finished (photo deletion). If that fails, the hourly cleanup deletes it. */
async function requestPhotoDeletion(scanId: string) {
  try {
    await inngest.send(fridgeScanFinished.create({ scanId }));
  } catch (error) {
    console.warn("[FoodSense] couldn't send fridge-scan/finished", error);
  }
}

// ------------------------------------------------------------- upload

/**
 * Step 1: checks the daily limit, creates the scan row (`uploading`) in the
 * active household and returns a signed upload URL for exactly its photo
 * path (created with the user's own client; the Storage policy only allows
 * this user's own `uploading` scan).
 */
export async function startFridgeScan(raw: {
  householdId: string;
  location: string;
}): Promise<Result<{ scanId: string; signedUrl: string }>> {
  const user = await requireUser();
  const parsed = z
    .object({ householdId: z.uuid(), location: z.enum(storageLocation.enumValues) })
    .safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Choose where the photo is from." };

  const household = await requireActiveHousehold();
  if (parsed.data.householdId !== household.id) {
    return {
      ok: false,
      error: `You've switched to "${household.name}" since opening this page. Reload and try again.`,
    };
  }

  const [{ recent }] = await db
    .select({ recent: count() })
    .from(fridgeScans)
    .where(
      and(
        eq(fridgeScans.householdId, household.id),
        gt(fridgeScans.createdAt, sql`now() - interval '24 hours'`),
      ),
    );
  if (recent >= FRIDGE_SCANS_PER_DAY) {
    return {
      ok: false,
      error: `Your household has scanned ${FRIDGE_SCANS_PER_DAY} photos in the last day. Try again tomorrow, or add items by hand.`,
    };
  }

  const scanId = randomUUID();
  const storagePath = fridgeScanStoragePath(household.id, scanId);
  await db.insert(fridgeScans).values({
    id: scanId,
    householdId: household.id,
    uploadedBy: user.id,
    storagePath,
    location: parsed.data.location,
    status: "uploading",
  });

  const supabase = await createClient();
  const { data, error } = await supabase.storage
    .from(FRIDGE_SCANS_BUCKET)
    .createSignedUploadUrl(storagePath);
  if (error || !data) {
    console.error("[FoodSense] createSignedUploadUrl (fridge) failed", error?.message);
    await db.delete(fridgeScans).where(eq(fridgeScans.id, scanId));
    return { ok: false, error: "Couldn't start the upload. Please try again." };
  }
  return { ok: true, scanId, signedUrl: data.signedUrl };
}

/** Starts (or restarts) reading: sends the event, or marks the scan failed if that fails. */
async function sendForReading(scanId: string): Promise<Result> {
  try {
    await inngest.send(fridgeScanUploaded.create({ scanId }));
    return { ok: true };
  } catch (error) {
    console.error("[FoodSense] couldn't send fridge-scan/uploaded", error);
    await db
      .update(fridgeScans)
      .set({ status: "failed", error: fridgeScanFailureMessage("unknown") })
      .where(and(eq(fridgeScans.id, scanId), eq(fridgeScans.status, "uploaded")));
    return { ok: false, error: "Couldn't start reading your photo. Please try again." };
  }
}

/** Step 2, after the browser uploaded the photo: `uploaded`, then the job. Uploader only. */
export async function finishFridgeScan(raw: { scanId: string }): Promise<Result> {
  const user = await requireUser();
  const parsed = scanRef.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Invalid scan." };

  const scan = await getFridgeScanForUser(user.id, parsed.data.scanId);
  if (!scan || scan.uploadedBy !== user.id) return { ok: false, error: "This scan no longer exists." };
  if (scan.status !== "uploading") return { ok: true };

  const updated = await db
    .update(fridgeScans)
    .set({ status: "uploaded" })
    .where(and(eq(fridgeScans.id, scan.id), eq(fridgeScans.status, "uploading")))
    .returning({ id: fridgeScans.id });
  if (updated.length === 0) return { ok: true };
  return sendForReading(scan.id);
}

/** "Try again": reads the same photo again (failed, or stuck reading for STUCK_SCAN_MS). */
export async function retryFridgeScan(raw: { scanId: string }): Promise<Result> {
  const user = await requireUser();
  const parsed = scanRef.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Invalid scan." };

  const scan = await getFridgeScanForUser(user.id, parsed.data.scanId);
  if (!scan) return { ok: false, error: "This scan no longer exists." };
  if (scan.imageDeletedAt) return { ok: false, error: "This photo has been deleted. Please take a new one." };

  const stuckBefore = new Date(Date.now() - STUCK_SCAN_MS);
  const updated = await db
    .update(fridgeScans)
    .set({ status: "uploaded", error: null })
    .where(
      and(
        eq(fridgeScans.id, scan.id),
        or(
          eq(fridgeScans.status, "failed"),
          and(inArray(fridgeScans.status, ["uploaded", "processing"]), lt(fridgeScans.updatedAt, stuckBefore)),
        ),
      ),
    )
    .returning({ id: fridgeScans.id });
  if (updated.length === 0) {
    return scan.status === "ready" || scan.status === "confirmed"
      ? { ok: true }
      : { ok: false, error: "It's still being read. Give it a moment." };
  }
  return sendForReading(scan.id);
}

/** Polled by the scan page about once a second. Null = not found / not yours. */
export async function getFridgeScanStatus(raw: { scanId: string }): Promise<FridgeScanView | null> {
  const user = await requireUser();
  const parsed = scanRef.safeParse(raw);
  if (!parsed.success) return null;
  return getFridgeScanView(user.id, parsed.data.scanId);
}

/** Discards a scan that hasn't been confirmed: nothing is applied, the photo is deleted. */
export async function cancelFridgeScan(raw: { scanId: string }): Promise<Result> {
  const user = await requireUser();
  const parsed = scanRef.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Invalid scan." };
  const scan = await getFridgeScanForUser(user.id, parsed.data.scanId);
  if (!scan) return { ok: false, error: "This scan no longer exists." };

  const updated = await db
    .update(fridgeScans)
    .set({ status: "cancelled" })
    .where(
      and(
        eq(fridgeScans.id, scan.id),
        inArray(fridgeScans.status, ["uploading", "uploaded", "processing", "ready", "failed"]),
      ),
    )
    .returning({ id: fridgeScans.id });
  if (updated.length === 0) return { ok: false, error: "This scan was already applied." };
  await requestPhotoDeletion(scan.id);
  return { ok: true };
}

// ------------------------------------------------------------- confirm

export type FridgeScanUndo = {
  scanId: string;
  /** Items the scan added (deleted again by undo, if nobody changed them). */
  added: { itemId: string }[];
  /** Used / wasted removals (reversed with the normal item undo). */
  tokens: UndoToken[];
};

export type ConfirmFridgeScanResult =
  | { ok: true; message: string; undo: FridgeScanUndo | null }
  | { ok: false; error: string; alreadyConfirmed?: boolean };

/**
 * Applies a reviewed scan in ONE transaction: the checked adds become items
 * (expiry predicted with the household's adapted shelf life, "added"
 * events), and the ticked removes go through the normal used / wasted logic
 * (version-checked, item_events, realtime). A remove whose item changed
 * meanwhile (used, moved, edited by someone else) is skipped, and the user
 * is told; it never fails the rest.
 */
export async function confirmFridgeScan(raw: ConfirmFridgeScanInput): Promise<ConfirmFridgeScanResult> {
  const user = await requireUser();
  const parsed = confirmFridgeScanSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input." };
  const input = parsed.data;
  const utcToday = today("UTC");
  if (input.today < addDays(utcToday, -1) || input.today > addDays(utcToday, 1)) {
    return { ok: false, error: "Check your device's date and try again." };
  }

  const scan = await getFridgeScanForUser(user.id, input.scanId);
  if (!scan) return { ok: false, error: "This scan no longer exists." };
  if (scan.status === "confirmed") {
    return { ok: false, alreadyConfirmed: true, error: "This scan was already applied." };
  }
  if (scan.status !== "ready") return { ok: false, error: "This scan isn't ready yet." };
  const householdId = scan.householdId;

  const detectionIds = [...input.adds, ...input.removes].map((d) => d.detectionId);
  if (new Set(detectionIds).size !== detectionIds.length) return { ok: false, error: "Invalid input." };

  const [rows, categoryRows, shelfLife] = await Promise.all([
    db.select().from(fridgeScanDetections).where(eq(fridgeScanDetections.scanId, scan.id)),
    db.select({ slug: categories.slug, avgPriceCents: categories.avgPriceCents }).from(categories),
    getHouseholdShelfLife(householdId),
  ]);
  const rowById = new Map(rows.map((r) => [r.id, r]));
  const validAdds = input.adds.every((a) => rowById.get(a.detectionId)?.suggestion === "add");
  const validRemoves = input.removes.every((r) => {
    const row = rowById.get(r.detectionId);
    return row?.suggestion === "remove" && row.matchedItemId === r.itemId;
  });
  if (!validAdds || !validRemoves) {
    return { ok: false, error: "This scan changed. Reload the page and try again." };
  }
  const avgPrice = new Map(categoryRows.map((c) => [c.slug, c.avgPriceCents]));
  if (input.adds.some((a) => !avgPrice.has(a.categorySlug))) {
    return { ok: false, error: "Choose a category for every item." };
  }

  // Removes: only items still active, in this household and location, at the
  // version the user saw. Anything else changed meanwhile: skipped.
  const removeItems =
    input.removes.length === 0
      ? []
      : await db
          .select()
          .from(inventoryItems)
          .where(
            and(
              eq(inventoryItems.householdId, householdId),
              inArray(inventoryItems.id, input.removes.map((r) => r.itemId)),
            ),
          );
  const itemById = new Map(removeItems.map((item) => [item.id, item]));
  const removable = input.removes.flatMap((r) => {
    const item = itemById.get(r.itemId);
    return item &&
      item.status === "active" &&
      item.location === scan.location &&
      item.version === r.version
      ? [{ ...r, item }]
      : [];
  });

  // Adds: the server works out the expiry (never trusts the client's preview).
  const newItems = input.adds.map((a) => {
    const { days } = resolveHouseholdDays({
      categorySlug: a.categorySlug,
      location: scan.location,
      shelfLife,
    });
    const { expiryDate, expirySource } = predictExpiryDate({ purchaseDate: input.today, days });
    return {
      householdId,
      name: a.name,
      categorySlug: a.categorySlug,
      quantity: a.quantity,
      unit: a.unit,
      location: scan.location,
      purchaseDate: input.today,
      expiryDate,
      expirySource,
      predictedDays: days,
      createdBy: user.id,
      updatedBy: user.id,
    };
  });

  let outcome: { added: InventoryItem[]; tokens: UndoToken[]; done: { detectionId: string; how: "used" | "wasted" }[] } | null;
  try {
    outcome = await db.transaction(async (tx) => {
      // Claim the scan first: a second confirm matches nothing.
      const [claimed] = await tx
        .update(fridgeScans)
        .set({ status: "confirmed", confirmedAt: new Date() })
        .where(and(eq(fridgeScans.id, scan.id), eq(fridgeScans.status, "ready")))
        .returning({ id: fridgeScans.id });
      if (!claimed) return null;

      const added = newItems.length === 0 ? [] : await tx.insert(inventoryItems).values(newItems).returning();
      if (added.length > 0) {
        await tx.insert(itemEvents).values(
          added.map((item) => ({
            householdId,
            itemId: item.id,
            userId: user.id,
            type: "added" as const,
            ...eventSnapshot(item),
          })),
        );
      }

      const tokens: UndoToken[] = [];
      const done: { detectionId: string; how: "used" | "wasted" }[] = [];
      for (const r of removable) {
        try {
          const result =
            r.how === "used"
              ? await applyItemUse(tx, { item: r.item, version: r.version, userId: user.id, amount: null })
              : await applyItemWaste(tx, {
                  item: r.item,
                  version: r.version,
                  userId: user.id,
                  amount: r.item.quantity,
                  categoryAvgPriceCents: avgPrice.get(r.item.categorySlug) ?? null,
                });
          tokens.push(result.undo);
          done.push({ detectionId: r.detectionId, how: r.how });
        } catch (error) {
          // Changed by someone else between our check and now: skip it. (The
          // failed UPDATE matched no row, so the transaction is still fine.)
          if (!(error instanceof VersionConflictError)) throw error;
        }
      }

      // Record what the user decided, for history (adds by sort order).
      const addedDetections = input.adds.map((a) => a.detectionId);
      await tx
        .update(fridgeScanDetections)
        .set({ decision: "skipped" })
        .where(
          and(
            eq(fridgeScanDetections.scanId, scan.id),
            inArray(fridgeScanDetections.suggestion, ["add", "remove"]),
          ),
        );
      if (addedDetections.length > 0) {
        await tx
          .update(fridgeScanDetections)
          .set({ decision: "added" })
          .where(and(eq(fridgeScanDetections.scanId, scan.id), inArray(fridgeScanDetections.id, addedDetections)));
      }
      for (const how of ["used", "wasted"] as const) {
        const ids = done.filter((d) => d.how === how).map((d) => d.detectionId);
        if (ids.length > 0) {
          await tx
            .update(fridgeScanDetections)
            .set({ decision: how })
            .where(and(eq(fridgeScanDetections.scanId, scan.id), inArray(fridgeScanDetections.id, ids)));
        }
      }
      return { added, tokens, done };
    });
  } catch (error) {
    console.error("[FoodSense] confirmFridgeScan failed", error);
    return { ok: false, error: "Couldn't save that. Please try again." };
  }
  if (!outcome) return { ok: false, alreadyConfirmed: true, error: "This scan was already applied." };

  await requestPhotoDeletion(scan.id);
  // Adaptive expiry learns from the removals, like the item actions.
  requestShelfLifeUpdate(
    removable
      .filter((r) => outcome.done.some((d) => d.detectionId === r.detectionId))
      .map((r) => ({ householdId, categorySlug: r.item.categorySlug, location: r.item.location })),
  );
  revalidateFood();

  const skipped = input.removes.length - outcome.done.length;
  const changed = outcome.added.length + outcome.done.length > 0;
  return {
    ok: true,
    message: confirmSummary({ added: outcome.added.length, removed: outcome.done.length, skipped }),
    undo: changed
      ? { scanId: scan.id, added: outcome.added.map((item) => ({ itemId: item.id })), tokens: outcome.tokens }
      : null,
  };
}

// ---------------------------------------------------------------- undo

const undoSchema = z.object({
  scanId: z.uuid(),
  added: z.array(z.object({ itemId: z.uuid() })).max(100),
  tokens: z.array(undoTokenSchema).max(200),
});

/**
 * Undo for a confirmed scan, all or nothing, within UNDO_WINDOW_MINUTES by
 * the user who confirmed it: the added items are deleted (only if nobody has
 * changed them: still version 1 and active; with their "added" events, so
 * they leave no trace), the removals are reversed with the normal item undo,
 * and the scan goes back to "ready" so it can be reviewed again.
 */
export async function undoFridgeScan(raw: unknown): Promise<Result<{ message: string }>> {
  const user = await requireUser();
  const parsed = undoSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Invalid input." };
  const input = parsed.data;

  const scan = await getFridgeScanForUser(user.id, input.scanId);
  if (!scan || scan.status !== "confirmed" || !scan.confirmedAt) {
    return { ok: false, error: "This can't be undone any more." };
  }
  if (Date.now() - scan.confirmedAt.getTime() > UNDO_WINDOW_MINUTES * 60_000) {
    return { ok: false, error: "It's too late to undo that." };
  }

  const ids = [...input.added.map((a) => a.itemId), ...input.tokens.map((t) => t.itemId)];
  const items =
    ids.length === 0
      ? []
      : await db
          .select()
          .from(inventoryItems)
          .where(and(eq(inventoryItems.householdId, scan.householdId), inArray(inventoryItems.id, ids)));
  const byId = new Map(items.map((item) => [item.id, item]));

  try {
    await db.transaction(async (tx) => {
      for (const { itemId } of input.added) {
        const item = byId.get(itemId);
        if (!item || item.createdBy !== user.id || item.status !== "active" || item.version !== 1) {
          throw new VersionConflictError();
        }
        await tx
          .delete(itemEvents)
          .where(and(eq(itemEvents.itemId, item.id), eq(itemEvents.type, "added")));
        await deleteItemVersioned(tx, item, 1, user.id);
      }
      for (const token of input.tokens) {
        const item = byId.get(token.itemId);
        if (!item) throw new VersionConflictError();
        if (!(await undoInTx(tx, { item, userId: user.id, ...token }))) throw new Error("too_late");
      }
      const [reopened] = await tx
        .update(fridgeScans)
        .set({ status: "ready", confirmedAt: null })
        .where(and(eq(fridgeScans.id, scan.id), eq(fridgeScans.status, "confirmed")))
        .returning({ id: fridgeScans.id });
      if (!reopened) throw new VersionConflictError();
      await tx
        .update(fridgeScanDetections)
        .set({ decision: null })
        .where(eq(fridgeScanDetections.scanId, scan.id));
    });
  } catch (error) {
    revalidateFood();
    if (error instanceof VersionConflictError) {
      return { ok: false, error: "Something changed since then, so this can't be undone." };
    }
    if (error instanceof Error && error.message === "too_late") {
      return { ok: false, error: "It's too late to undo that." };
    }
    console.error("[FoodSense] undoFridgeScan failed", error);
    return { ok: false, error: "Couldn't undo that. Please try again." };
  }

  requestShelfLifeUpdate(
    items
      .filter((item) => input.tokens.some((t) => t.itemId === item.id))
      .map((item) => ({ householdId: item.householdId, categorySlug: item.categorySlug, location: item.location })),
  );
  revalidateFood();
  return { ok: true, message: "Undone: your inventory is as it was" };
}
