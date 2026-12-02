"use server";

import { randomUUID } from "node:crypto";

import { and, eq, inArray, lt, or } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/db";
import { receipts } from "@/db/schema";
import { inngest } from "@/inngest/client";
import { receiptUploaded } from "@/inngest/events";
import { requireUser } from "@/lib/auth";
import { requireActiveHousehold } from "@/lib/household";
import {
  RECEIPTS_BUCKET,
  receiptFailureMessage,
  STUCK_READING_MS,
  receiptStoragePath,
  type ReceiptView,
} from "@/lib/receipts";
import { getReceiptForUser, getReceiptView } from "@/lib/receipts-server";
import { createClient } from "@/lib/supabase/server";

// Receipt upload + status actions. Every action gets the user from the
// session (requireUser), validates input with zod, and checks membership of
// the receipt's (or active) household on the server. Storage is accessed only
// with the USER's client; the admin client is for the background job.

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const receiptRef = z.object({ receiptId: z.uuid({ error: "Invalid receipt." }) });

/**
 * Step 1: creates the receipts row (status `uploading`) in the active
 * household and returns a signed upload URL for exactly its photo path.
 * The URL is created with the user's own Supabase client; the Storage policy
 * only allows it for this user's own `uploading` receipt.
 */
export async function startReceiptUpload(raw: {
  householdId: string;
}): Promise<Result<{ receiptId: string; signedUrl: string }>> {
  const user = await requireUser();
  const parsed = z.object({ householdId: z.uuid() }).safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Invalid household." };

  // Verifies membership (redirects to /login or /onboarding otherwise).
  const household = await requireActiveHousehold();
  if (parsed.data.householdId !== household.id) {
    return {
      ok: false,
      error: `You've switched to "${household.name}" since opening this page. Reload and try again.`,
    };
  }

  const receiptId = randomUUID();
  const storagePath = receiptStoragePath(household.id, receiptId);
  await db.insert(receipts).values({
    id: receiptId,
    householdId: household.id,
    uploadedBy: user.id,
    storagePath,
    status: "uploading",
  });

  const supabase = await createClient();
  const { data, error } = await supabase.storage
    .from(RECEIPTS_BUCKET)
    .createSignedUploadUrl(storagePath);
  if (error || !data) {
    console.error("[FoodSense] createSignedUploadUrl failed", error?.message);
    await db.delete(receipts).where(eq(receipts.id, receiptId));
    return { ok: false, error: "Couldn't start the upload. Please try again." };
  }

  return { ok: true, receiptId, signedUrl: data.signedUrl };
}

/** Starts (or restarts) reading: sends the event, or marks the receipt failed if that fails. */
async function sendForReading(receiptId: string): Promise<Result> {
  try {
    await inngest.send(receiptUploaded.create({ receiptId }));
    return { ok: true };
  } catch (error) {
    console.error("[FoodSense] couldn't send receipt/uploaded", error);
    await db
      .update(receipts)
      .set({ status: "failed", error: receiptFailureMessage("unknown") })
      .where(and(eq(receipts.id, receiptId), eq(receipts.status, "uploaded")));
    return { ok: false, error: "Couldn't start reading your receipt. Please try again." };
  }
}

/**
 * Step 2, after the browser uploaded the photo: marks the receipt `uploaded`
 * and sends "receipt/uploaded" to the background job. Only the uploader can
 * finish their own upload.
 */
export async function finishReceiptUpload(raw: { receiptId: string }): Promise<Result> {
  const user = await requireUser();
  const parsed = receiptRef.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Invalid receipt." };

  const receipt = await getReceiptForUser(user.id, parsed.data.receiptId);
  if (!receipt || receipt.uploadedBy !== user.id) {
    return { ok: false, error: "This receipt no longer exists." };
  }
  if (receipt.status !== "uploading") return { ok: true }; // already done (double submit)

  const updated = await db
    .update(receipts)
    .set({ status: "uploaded" })
    .where(and(eq(receipts.id, receipt.id), eq(receipts.status, "uploading")))
    .returning({ id: receipts.id });
  if (updated.length === 0) return { ok: true };

  return sendForReading(receipt.id);
}

/**
 * "Try again": reads the same photo again. For a failed receipt, or one stuck
 * reading for over STUCK_READING_MS. If the old run does finish after all,
 * only the first save counts (saveParsedReceipt needs status "processing").
 */
export async function retryReceipt(raw: { receiptId: string }): Promise<Result> {
  const user = await requireUser();
  const parsed = receiptRef.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Invalid receipt." };

  const receipt = await getReceiptForUser(user.id, parsed.data.receiptId);
  if (!receipt) return { ok: false, error: "This receipt no longer exists." };

  const stuckBefore = new Date(Date.now() - STUCK_READING_MS);
  const retryable = or(
    eq(receipts.status, "failed"),
    and(inArray(receipts.status, ["uploaded", "processing"]), lt(receipts.updatedAt, stuckBefore)),
  );
  const updated = await db
    .update(receipts)
    .set({ status: "uploaded", error: null })
    .where(and(eq(receipts.id, receipt.id), retryable))
    .returning({ id: receipts.id });
  if (updated.length === 0) {
    // Already read, or still within its normal reading time.
    return receipt.status === "parsed" || receipt.status === "confirmed"
      ? { ok: true }
      : { ok: false, error: "It's still being read. Give it a moment." };
  }

  return sendForReading(receipt.id);
}

/** Polled by the receipt page about once a second. Null = not found / not yours. */
export async function getReceiptStatus(raw: { receiptId: string }): Promise<ReceiptView | null> {
  const user = await requireUser();
  const parsed = receiptRef.safeParse(raw);
  if (!parsed.success) return null;
  return getReceiptView(user.id, parsed.data.receiptId);
}
