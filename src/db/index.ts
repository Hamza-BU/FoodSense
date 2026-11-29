import "server-only";

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "./schema";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error(
    "Missing DATABASE_URL. Set it in .env.local to the Supabase transaction pooler " +
      "URL (port 6543; Supabase dashboard → Connect), then restart the dev server.",
  );
}

// Reuse one connection across hot reloads in dev, so each reload doesn't
// open a new pool.
const globalForDb = globalThis as unknown as {
  postgresClient?: ReturnType<typeof postgres>;
};

// prepare: false is required by Supabase's transaction pooler (pgbouncer
// transaction mode doesn't support prepared statements).
const client = globalForDb.postgresClient ?? postgres(databaseUrl, { prepare: false });

if (process.env.NODE_ENV !== "production") {
  globalForDb.postgresClient = client;
}

export const db = drizzle(client, { schema });
