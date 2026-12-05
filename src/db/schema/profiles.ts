import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
// Supabase's auth.users table. Imported only as a foreign key target and NOT
// re-exported from the schema index, so drizzle-kit never tries to create or
// alter the auth schema (Supabase manages it).
import { authUsers } from "drizzle-orm/supabase";

// RLS is on, with no policies yet. Policies will be added when we build
// Realtime. Server code connects as the database owner, so RLS doesn't block it.
export const profiles = pgTable(
  "profiles",
  {
    id: uuid("id")
      .primaryKey()
      .references(() => authUsers.id, { onDelete: "cascade" }),
    displayName: text("display_name"),
    // IANA name, e.g. "America/New_York". Saved from the browser when it
    // changes (TimezoneSync). Decides the user's local "today" and notify hour.
    timezone: text("timezone").notNull().default("UTC"),
    // Notification preferences for the daily expiry digest.
    notifyPush: boolean("notify_push").notNull().default(true),
    notifyEmail: boolean("notify_email").notNull().default(false),
    // Local hour (0-23) to send the digest. 18 = 6 PM.
    notifyHour: integer("notify_hour").notNull().default(18),
    // Last "Send test email" on /settings: limits it to once a minute per user
    // (sendTestEmail claims it with a conditional UPDATE). Null = never.
    lastTestEmailAt: timestamp("last_test_email_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    check("profiles_notify_hour_check", sql`${table.notifyHour} BETWEEN 0 AND 23`),
    // The hourly expiry check looks users up by (notify_hour, timezone).
    index("profiles_notify_hour_timezone_idx").on(table.notifyHour, table.timezone),
  ],
).enableRLS();

export type Profile = typeof profiles.$inferSelect;
export type NewProfile = typeof profiles.$inferInsert;
