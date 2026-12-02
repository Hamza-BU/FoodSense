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

// Settings for Supabase's transaction pooler (Supavisor, port 6543):
// - prepare: false: transaction mode doesn't support prepared statements.
// - max_pipeline: 1: NEVER send a second query on a connection before the
//   first one's answer arrives. Supavisor (before 2.10) answers only the first
//   of pipelined queries; the rest hang forever. postgres.js pipelines (default
//   up to 100 per connection) whenever more queries are in flight than there
//   are connections, which a burst of parallel page renders (e.g. prefetched
//   tabs) easily causes. The hung queries then tie up pooler connections, and
//   every page that needs the database fails (seen as an endless reload loop
//   in dev). With 1, extra queries wait for a free connection instead.
// - query_timeout: a backstop: a query that gets no answer in 20 s (waiting
//   for a connection + running) is cancelled with QUERY_TIMEOUT instead of
//   hanging the request.
const client =
  globalForDb.postgresClient ??
  postgres(databaseUrl, { prepare: false, max_pipeline: 1, query_timeout: 20 });

if (process.env.NODE_ENV !== "production") {
  globalForDb.postgresClient = client;
}

export const db = drizzle(client, { schema });
