import { inngest } from "@/inngest/client";
import { shelfLifeObserve } from "@/inngest/events";
import {
  findRecentShelfLifeTargets,
  recomputeShelfLife,
  type ShelfLifeTarget,
} from "@/lib/adaptive-expiry-server";

// Adaptive expiry (src/lib/adaptive-expiry.ts): recomputes a household's
// learned shelf life for one category + location from the database. The
// event only says WHICH row to recompute; nothing else in it is used.

/**
 * After an item is used or wasted (or that's undone). Debounced per
 * household + category + location: "I cooked this" with 6 items, or a burst
 * of actions, runs once, 30 s after the last of them.
 */
export const observeShelfLife = inngest.createFunction(
  {
    id: "observe-shelf-life",
    name: "Learn shelf life (after use / waste)",
    triggers: [shelfLifeObserve],
    debounce: {
      key: 'event.data.householdId + "|" + event.data.categorySlug + "|" + event.data.location',
      period: "30s",
    },
  },
  async ({ event, step }) => {
    const target: ShelfLifeTarget = {
      householdId: event.data.householdId,
      categorySlug: event.data.categorySlug,
      location: event.data.location,
    };
    return step.run("recompute", () => recomputeShelfLife(target));
  },
);

/** Targets recomputed per step. */
const BATCH_SIZE = 25;

/**
 * Nightly safety net (03:45 UTC): recomputes every household + category +
 * location that had a used or wasted event in the last 25 hours, in case an
 * observe event was lost (e.g. Inngest was unreachable when it was sent).
 */
export const nightlyShelfLife = inngest.createFunction(
  {
    id: "nightly-shelf-life",
    name: "Learn shelf life (nightly)",
    triggers: [{ cron: "45 3 * * *" }],
  },
  async ({ step }) => {
    const targets = await step.run("find-recent", () =>
      findRecentShelfLifeTargets(new Date(Date.now() - 25 * 60 * 60 * 1000)),
    );

    const batches: ShelfLifeTarget[][] = [];
    for (let i = 0; i < targets.length; i += BATCH_SIZE) {
      batches.push(targets.slice(i, i + BATCH_SIZE));
    }

    const results = await Promise.all(
      batches.map((batch, index) =>
        step
          .run(`recompute-batch-${index + 1}`, async () => {
            const outcomes = await Promise.allSettled(batch.map((t) => recomputeShelfLife(t)));
            const failed = outcomes.filter((o) => o.status === "rejected");
            for (const f of failed) console.error("[FoodSense] shelf-life recompute failed", f.reason);
            if (failed.length > 0) throw new Error(`${failed.length} of ${batch.length} failed`);
            return outcomes.filter((o) => o.status === "fulfilled" && o.value.status === "learned").length;
          })
          .catch((error: unknown) => {
            console.error(`[FoodSense] nightly shelf-life batch ${index + 1} failed`, error);
            return 0;
          }),
      ),
    );

    return { targets: targets.length, learned: results.reduce((a, b) => a + b, 0) };
  },
);
