import { eventType } from "inngest";
import { z } from "zod";

import { inngest } from "@/inngest/client";
import {
  createDailyDigest,
  deliverDigest,
  findDueUsers,
  type DueUser,
} from "@/lib/digest-server";

// The daily expiry check. Runs every hour, on the hour. Each run handles the
// users whose local time is their notify hour (default 18 = 6 PM): it finds
// their active items expiring today or tomorrow (their local dates) across all
// their households, and stores ONE notification_digests row per user per
// local date. Each channel (push, email) of that digest is claimed before it's
// sent (sent_*_at set only if still null; see deliverDigest), so a user never
// gets more than one expiry notification per channel a day, even if a step
// retries or two runs overlap. A retry re-delivers only the channels that
// haven't gone out yet.

/** Users per step. A failing batch retries on its own without blocking the others. */
const BATCH_SIZE = 50;

/**
 * Run the check by hand (Inngest dev server → Send event), optionally as if it
 * were a given time: { "at": "2026-12-01T23:00:00Z" }.
 */
export const expiryCheckRequested = eventType("foodsense/expiry-check.requested", {
  schema: z.object({ at: z.iso.datetime({ offset: true }).optional() }),
});

type BatchResult = { users: number; created: number; failed: number };

export const expiryCheck = inngest.createFunction(
  {
    id: "daily-expiry-check",
    name: "Daily expiry check",
    triggers: [{ cron: "0 * * * *" }, expiryCheckRequested],
  },
  async ({ event, step }) => {
    // Fix the instant once (step results are memoized), so retries and
    // replays all use the same hour and the same local dates.
    const at = await step.run("pick-time", () => {
      const requested = event.is(expiryCheckRequested) ? event.data.at : undefined;
      return (requested ? new Date(requested) : new Date()).toISOString();
    });

    const users = await step.run("find-due-users", () => findDueUsers(new Date(at)));

    const batches: DueUser[][] = [];
    for (let i = 0; i < users.length; i += BATCH_SIZE) {
      batches.push(users.slice(i, i + BATCH_SIZE));
    }

    // Batches run as parallel steps. A batch that still fails after its
    // retries is logged and counted; the other batches carry on.
    const results = await Promise.all(
      batches.map((batch, index) =>
        step
          .run(`digest-batch-${index + 1}`, () => processBatch(batch, new Date(at)))
          .catch((error: unknown): BatchResult => {
            console.error(`[FoodSense] expiry check batch ${index + 1} failed`, error);
            return { users: batch.length, created: 0, failed: batch.length };
          }),
      ),
    );

    return {
      at,
      dueUsers: users.length,
      batches: batches.length,
      digestsCreated: results.reduce((sum, r) => sum + r.created, 0),
      failedUsers: results.reduce((sum, r) => sum + r.failed, 0),
    };
  },
);

/**
 * Builds (and delivers) each user's digest. One user's error doesn't stop the
 * rest of the batch; if any failed, the step throws afterwards so Inngest
 * retries it. A retry is safe: today's existing digest is reused, and only its
 * channels that haven't been sent yet (sent_*_at null) are delivered.
 */
async function processBatch(users: DueUser[], at: Date): Promise<BatchResult> {
  const outcomes = await Promise.allSettled(
    users.map(async (user) => {
      const today = await createDailyDigest(user, at);
      if (!today) return false;
      await deliverDigest(today.digest);
      return today.created;
    }),
  );

  const failures = outcomes.filter((o) => o.status === "rejected");
  for (const failure of failures) {
    console.error("[FoodSense] expiry digest failed for a user", failure.reason);
  }
  if (failures.length > 0) {
    throw new Error(`${failures.length} of ${users.length} users failed in this batch`);
  }

  return {
    users: users.length,
    created: outcomes.filter((o) => o.status === "fulfilled" && o.value).length,
    failed: 0,
  };
}
