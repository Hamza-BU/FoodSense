import {
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import type { DigestPayload } from "../../lib/digest";
import { profiles } from "./profiles";

// One daily expiry digest per user per local date, built by the hourly
// expiry check (src/inngest/functions/expiry-check.ts).
//
// UNIQUE (user_id, local_date) is what guarantees a user never gets more than
// one expiry notification a day: the job inserts with ON CONFLICT DO NOTHING
// and only delivers when the insert actually created the row, so retries and
// overlapping runs can't send twice.
//
// RLS is on, with no policies yet (server code bypasses RLS).
export const notificationDigests = pgTable(
  "notification_digests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    // The user's local date the digest is for ("YYYY-MM-DD").
    localDate: date("local_date", { mode: "string" }).notNull(),
    itemCount: integer("item_count").notNull(),
    // Items grouped by household: { households: [{ id, name, items: [{ name, location, expiryDate }] }] }.
    payload: jsonb("payload").$type<DigestPayload>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    // Set when each channel has delivered it (push and email come later).
    sentPushAt: timestamp("sent_push_at", { withTimezone: true }),
    sentEmailAt: timestamp("sent_email_at", { withTimezone: true }),
  },
  (table) => [
    unique("notification_digests_user_local_date_unique").on(table.userId, table.localDate),
  ],
).enableRLS();

// One row per browser/device that turned on push (Web Push API). Written by
// subscribePush / unsubscribePush (src/lib/push-actions.ts); read by
// deliverDigest (src/lib/digest-server.ts), which deletes rows the push
// service reports as gone (404/410). The endpoint is unique: if another user
// signs in on the same browser and subscribes, the row moves to them.
// RLS is on, with no policies yet (server code bypasses RLS).
export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    // The push service URL for this browser. Acts as the subscription's identity.
    endpoint: text("endpoint").notNull().unique(),
    // Encryption keys from PushSubscription.toJSON().keys.
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    // Last time a push was sent to it successfully. Null = never.
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  },
  (table) => [index("push_subscriptions_user_id_idx").on(table.userId)],
).enableRLS();

export type PushSubscriptionRow = typeof pushSubscriptions.$inferSelect;
export type NewPushSubscriptionRow = typeof pushSubscriptions.$inferInsert;

export type NotificationDigest = typeof notificationDigests.$inferSelect;
export type NewNotificationDigest = typeof notificationDigests.$inferInsert;
