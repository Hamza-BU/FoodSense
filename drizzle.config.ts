import { config } from "dotenv";
import { defineConfig } from "drizzle-kit";

config({ path: ".env.local", quiet: true });

const directUrl = process.env.DIRECT_URL ?? "";
// `generate` only diffs the schema files, so it works without a database.
// Every other command (migrate, studio) needs a real connection.
const isGenerate = process.argv.includes("generate");
if (!directUrl && !isGenerate) {
  throw new Error(
    "Missing DIRECT_URL. Set it in .env.local to the Supabase session pooler URL " +
      "(port 5432; Supabase dashboard → Connect).",
  );
}

export default defineConfig({
  schema: "./src/db/schema",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: { url: directUrl },
  // Only manage our own schema; Supabase owns auth, storage, etc.
  schemaFilter: ["public"],
  strict: true,
  verbose: true,
});
