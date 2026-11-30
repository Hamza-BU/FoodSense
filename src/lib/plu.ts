import "server-only";

import { eq } from "drizzle-orm";

import { db } from "@/db";
import { pluCodes, type PluCode, type StorageLocation } from "@/db/schema";

// Produce PLU codes (src/db/schema/plu-codes.ts). Looked up only in our own
// table, never on Open Food Facts (OFF doesn't have them). Codes are the
// 4-digit base code; organic ("9" prefix) is handled by the caller.

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function getPluCode(code: string): Promise<PluCode | null> {
  const [row] = await db.select().from(pluCodes).where(eq(pluCodes.code, code)).limit(1);
  return row ?? null;
}

/**
 * Remembers a produce code a user named, so the next scan is prefilled.
 * Never overwrites an existing row: seed rows (the official list) and codes
 * another user already named stay as they are.
 */
export async function rememberUserPlu(
  tx: Tx,
  {
    code,
    name,
    categorySlug,
    location,
    categoryDefaultLocation,
    userId,
  }: {
    code: string;
    name: string;
    categorySlug: string;
    location: StorageLocation;
    categoryDefaultLocation: StorageLocation | null;
    userId: string;
  },
): Promise<void> {
  await tx
    .insert(pluCodes)
    .values({
      code,
      name,
      categorySlug,
      // Only worth storing when it differs from the category's default.
      defaultLocation: location === categoryDefaultLocation ? null : location,
      source: "user",
      createdBy: userId,
    })
    .onConflictDoNothing({ target: pluCodes.code });
}
