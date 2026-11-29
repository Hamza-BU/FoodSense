import { pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
// Supabase's auth.users table. Imported only as a foreign key target and NOT
// re-exported from the schema index, so drizzle-kit never tries to create or
// alter the auth schema (Supabase manages it).
import { authUsers } from "drizzle-orm/supabase";

// RLS is on, with no policies yet. Policies will be added when we build
// Realtime. Server code connects as the database owner, so RLS doesn't block it.
export const profiles = pgTable("profiles", {
  id: uuid("id")
    .primaryKey()
    .references(() => authUsers.id, { onDelete: "cascade" }),
  displayName: text("display_name"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
}).enableRLS();

export type Profile = typeof profiles.$inferSelect;
export type NewProfile = typeof profiles.$inferInsert;
