import "server-only";

import { after } from "next/server";

import type { StorageLocation } from "@/db/schema";
import { inngest } from "@/inngest/client";
import { shelfLifeObserve } from "@/inngest/events";

export type ShelfLifeTarget = {
  householdId: string;
  categorySlug: string;
  location: StorageLocation;
};

/**
 * Asks the shelf-life job to recompute these (household, category, location)
 * rows, after the response is sent (next/server after()). Call it after the
 * action's transaction has committed. Never makes the user's action fail: if
 * Inngest can't be reached it logs and carries on (the nightly run catches up).
 * The freezer is skipped: it's never adapted.
 */
export function requestShelfLifeUpdate(targets: ShelfLifeTarget[]): void {
  const unique = new Map<string, ShelfLifeTarget>();
  for (const t of targets) {
    if (t.location === "freezer") continue;
    unique.set(`${t.householdId}|${t.categorySlug}|${t.location}`, {
      householdId: t.householdId,
      categorySlug: t.categorySlug,
      location: t.location,
    });
  }
  if (unique.size === 0) return;
  after(async () => {
    try {
      await inngest.send([...unique.values()].map((data) => shelfLifeObserve.create(data)));
    } catch (error) {
      console.warn("[FoodSense] couldn't request a shelf-life update", error);
    }
  });
}
