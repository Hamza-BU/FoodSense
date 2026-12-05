"use server";

import { and, eq, inArray, or, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";

import { db } from "@/db";
import { inventoryItems, itemEvents, receiptCorrections, receiptLines, receipts } from "@/db/schema";
import { inngest } from "@/inngest/client";
import { receiptConfirmed } from "@/inngest/events";
import { requireUser } from "@/lib/auth";
import { predictExpiryDate, resolveShelfLifeDays, today } from "@/lib/expiry";
import { getHouseholdShelfLife } from "@/lib/expiry-server";
import { getCategories } from "@/lib/inventory";
import { eventSnapshot } from "@/lib/item-math";
import { planCorrections } from "@/lib/receipt-corrections";
import {
  confirmMessage,
  measureAccuracy,
  parseConfirmPayload,
  type ConfirmReceiptInput,
} from "@/lib/receipt-review";
import { getReceiptForUser } from "@/lib/receipts-server";

// Confirming a reviewed receipt: its checked lines become inventory items.
// Like every action: the user comes from the session, the input is validated
// with zod, and membership of the receipt's OWN household is checked on the
// server (getReceiptForUser). The items go into that household.

export type ConfirmReceiptResult =
  | { ok: true; message: string; count: number }
  | { ok: false; error: string; alreadyConfirmed?: boolean };

export async function confirmReceipt(raw: ConfirmReceiptInput): Promise<ConfirmReceiptResult> {
  const user = await requireUser();
  const parsed = parseConfirmPayload(raw, today("UTC"));
  if (!parsed.ok) return parsed;
  const input = parsed.data;

  const receipt = await getReceiptForUser(user.id, input.receiptId);
  if (!receipt) return { ok: false, error: "This receipt no longer exists." };
  if (receipt.status === "confirmed") {
    return { ok: false, alreadyConfirmed: true, error: "These items were already added." };
  }
  if (receipt.status !== "parsed") {
    return { ok: false, error: "This receipt isn't ready to add yet." };
  }
  const householdId = receipt.householdId;

  const [lineRows, categoryList, shelfLife] = await Promise.all([
    db.select().from(receiptLines).where(eq(receiptLines.receiptId, receipt.id)),
    getCategories(),
    // The receipt's household's rules (base + learned), like the review screen.
    getHouseholdShelfLife(householdId),
  ]);
  const lineIds = new Set(lineRows.map((row) => row.id));
  if (input.lines.some((line) => !lineIds.has(line.lineId))) {
    return { ok: false, error: "This receipt changed. Reload the page and try again." };
  }
  const knownCategories = new Set(categoryList.map((c) => c.slug));
  const defaultLocationOf = new Map(categoryList.map((c) => [c.slug, c.defaultLocation]));
  if (input.lines.some((line) => !knownCategories.has(line.categorySlug))) {
    return { ok: false, error: "Choose a category for every item." };
  }

  // Expiry is recomputed here with the shared rules; the screen's preview is
  // never sent. Same function as getShelfLifeDays(), from one load of the
  // household's rules.
  const newItems = input.lines.map((line) => {
    const { days } = resolveShelfLifeDays({
      categorySlug: line.categorySlug,
      location: line.location,
      rules: shelfLife.rules[line.categorySlug],
    });
    const { expiryDate, expirySource } = predictExpiryDate({
      purchaseDate: input.purchaseDate,
      days,
    });
    return {
      householdId,
      name: line.name,
      categorySlug: line.categorySlug,
      quantity: line.quantity,
      unit: line.unit,
      location: line.location,
      purchaseDate: input.purchaseDate,
      expiryDate,
      expirySource,
      predictedDays: days,
      priceCents: line.priceCents,
      createdBy: user.id,
      updatedBy: user.id,
    };
  });

  // The AI's own answer. Lines read before the ai_* columns existed fall
  // back to what was shown (no correction could have been applied to them).
  const finalById = new Map(input.lines.map((line) => [line.lineId, line]));
  const expiredIds = new Set(input.expiredLineIds);
  const withAnswers = lineRows.map((row) => {
    const legacy = row.aiIsFood === null;
    const final = finalById.get(row.id);
    return {
      row,
      ai: {
        isFood: legacy ? row.isFood : (row.aiIsFood ?? row.isFood),
        name: legacy ? row.name : row.aiName,
        categorySlug: legacy ? row.categorySlug : row.aiCategorySlug,
      },
      final: final ?? null,
    };
  });

  const accuracy = measureAccuracy(
    withAnswers.map(({ row, ai, final }) => ({
      ai,
      shown: { isFood: row.isFood, name: row.name, categorySlug: row.categorySlug },
      appliedCorrection: row.appliedCorrection,
      final: final ? { name: final.name, categorySlug: final.categorySlug } : null,
      leftOutAsExpired: expiredIds.has(row.id),
    })),
  );
  const corrections = planCorrections(
    withAnswers.map(({ row, ai, final }) => ({
      rawText: row.rawText,
      ai: { name: ai.name, categorySlug: ai.categorySlug },
      appliedCorrection: row.appliedCorrection,
      shownUnit: row.unit,
      final: final
        ? {
            name: final.name,
            categorySlug: final.categorySlug,
            unit: final.unit,
            location: final.location,
            // Known: every category was checked above.
            defaultLocation: defaultLocationOf.get(final.categorySlug) ?? final.location,
          }
        : null,
    })),
    input.storeName,
  );

  let added: number | null;
  try {
    added = await db.transaction(async (tx) => {
      // Claim the receipt first: only one confirm can move it out of
      // "parsed" (a second one waits on the row lock, then matches nothing),
      // so items are never added twice.
      const [claimed] = await tx
        .update(receipts)
        .set({
          status: "confirmed",
          confirmedAt: new Date(),
          storeName: input.storeName,
          purchaseDate: input.purchaseDate,
          accuracy: accuracy.ai.rate,
        })
        .where(and(eq(receipts.id, receipt.id), eq(receipts.status, "parsed")))
        .returning({ id: receipts.id });
      if (!claimed) return null;

      const items = await tx.insert(inventoryItems).values(newItems).returning();
      await tx.insert(itemEvents).values(
        items.map((item) => ({
          householdId,
          itemId: item.id,
          userId: user.id,
          type: "added" as const,
          ...eventSnapshot(item),
        })),
      );

      // What the user confirmed, per line (left-out lines: final_included false).
      await tx
        .update(receiptLines)
        .set({ finalIncluded: false })
        .where(eq(receiptLines.receiptId, receipt.id));
      const values = sql.join(
        input.lines.map(
          (l) =>
            sql`(${l.lineId}::uuid, ${l.name}::text, ${l.categorySlug}::text, ${l.quantity}::numeric, ${l.unit}::text, ${l.location}::storage_location, ${l.priceCents}::integer)`,
        ),
        sql`, `,
      );
      await tx.execute(sql`
        update receipt_lines as l set
          final_included = true,
          final_name = v.name,
          final_category_slug = v.category_slug,
          final_quantity = v.quantity,
          final_unit = v.unit,
          final_location = v.location,
          final_price_cents = v.price_cents
        from (values ${values}) as v(id, name, category_slug, quantity, unit, location, price_cents)
        where l.id = v.id and l.receipt_id = ${receipt.id}::uuid`);

      // Learn from the changes (this household only).
      if (corrections.upserts.length > 0) {
        await tx
          .insert(receiptCorrections)
          .values(corrections.upserts.map((c) => ({ householdId, ...c })))
          .onConflictDoUpdate({
            target: [receiptCorrections.householdId, receiptCorrections.storeKey, receiptCorrections.rawKey],
            set: {
              name: sql`excluded.name`,
              categorySlug: sql`excluded.category_slug`,
              // No unit this time: keep the one saved before.
              unit: sql`coalesce(excluded.unit, receipt_corrections.unit)`,
              // Explicit: null (the category's usual place) clears a saved one.
              location: sql`excluded.location`,
              updatedAt: sql`now()`,
            },
          });
      }
      if (corrections.remove.length > 0) {
        await tx.delete(receiptCorrections).where(
          and(
            eq(receiptCorrections.householdId, householdId),
            or(
              ...corrections.remove.map((r) =>
                and(
                  eq(receiptCorrections.rawKey, r.rawKey),
                  inArray(receiptCorrections.storeKey, [r.storeKey, ""]),
                ),
              ),
            ),
          ),
        );
      }

      return items.length;
    });
  } catch (error) {
    console.error("[FoodSense] confirmReceipt failed", error);
    return { ok: false, error: "Couldn't add the items. Please try again." };
  }

  if (added === null) {
    return { ok: false, alreadyConfirmed: true, error: "These items were already added." };
  }

  const pct = (rate: number | null) => (rate === null ? "n/a" : `${Math.round(rate * 100)}%`);
  console.info(
    `[FoodSense] receipt ${receipt.id} confirmed: ${added} added; ` +
      `AI accuracy ${pct(accuracy.ai.rate)} (${accuracy.ai.kept}/${accuracy.ai.total}), ` +
      `remembered ${pct(accuracy.remembered.rate)} (${accuracy.remembered.kept}/${accuracy.remembered.total}), ` +
      `on screen ${pct(accuracy.onScreen.rate)} (${accuracy.onScreen.kept}/${accuracy.onScreen.total}); ` +
      `corrections saved ${corrections.upserts.length}, removed ${corrections.remove.length}`,
  );

  // The photo isn't needed any more: a background job deletes it. If the
  // event can't be sent, the daily cleanup deletes it instead.
  try {
    await inngest.send(receiptConfirmed.create({ receiptId: receipt.id }));
  } catch (error) {
    console.error("[FoodSense] couldn't send receipt/confirmed", error);
  }

  revalidatePath("/inventory");
  return { ok: true, count: added, message: confirmMessage(added, input.storeName) };
}
