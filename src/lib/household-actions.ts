"use server";

import { and, asc, eq, ne, sql } from "drizzle-orm";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { db } from "@/db";
import { householdMembers, households, profiles } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import {
  getMembership,
  getUserHouseholds,
  setActiveHouseholdCookie,
} from "@/lib/household";
import { generateInviteCode, INVITE_CODE_LENGTH } from "@/lib/invite-code";

// Every action here:
//  1. gets the user from the verified session (requireUser),
//  2. validates input with zod,
//  3. re-checks membership (and ownership where needed) in the database.
// Household ids from the client are only ever used after that check.

export type FormState = {
  error?: string;
  success?: string;
  // Echoed back so a form keeps what the user typed after an error.
  value?: string;
};

const MAX_CODE_ATTEMPTS = 5;

const householdName = z
  .string()
  .trim()
  .min(1, { error: "Give your household a name." })
  .max(50, { error: "Keep the name under 50 characters." });

const householdId = z.uuid({ error: "Invalid household." });

const inviteCode = z
  .string()
  .transform((v) => v.replace(/\s+/g, "").toUpperCase())
  .pipe(
    z
      .string()
      .length(INVITE_CODE_LENGTH, {
        error: `Invite codes are ${INVITE_CODE_LENGTH} characters.`,
      })
      .regex(/^[A-Z0-9]+$/, { error: "Codes only use letters and numbers." }),
  );

function formString(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

function firstIssue(error: z.ZodError) {
  return error.issues[0]?.message ?? "Invalid input.";
}

// Postgres unique_violation, whether thrown directly or wrapped by Drizzle.
function isUniqueViolation(error: unknown): boolean {
  const code = (e: unknown) =>
    typeof e === "object" && e !== null && "code" in e
      ? (e as { code?: unknown }).code
      : undefined;
  return (
    code(error) === "23505" ||
    (typeof error === "object" &&
      error !== null &&
      "cause" in error &&
      code((error as { cause?: unknown }).cause) === "23505")
  );
}

// Profiles are created by the auth trigger; this covers accounts made before
// the trigger existed, so the foreign keys below never fail.
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function ensureProfile(tx: typeof db | Tx, userId: string) {
  await tx.insert(profiles).values({ id: userId }).onConflictDoNothing();
}

// ---------------------------------------------------------------- onboarding

export async function createHousehold(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser();
  const value = formString(formData, "name");
  const parsed = householdName.safeParse(value);
  if (!parsed.success) return { error: firstIssue(parsed.error), value };

  // Create the household and add the owner together, or not at all.
  const created = await db.transaction(async (tx) => {
    await ensureProfile(tx, user.id);

    for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt++) {
      const [household] = await tx
        .insert(households)
        .values({
          name: parsed.data,
          inviteCode: generateInviteCode(),
          createdBy: user.id,
        })
        // Code already taken? Insert nothing and try another code.
        .onConflictDoNothing({ target: households.inviteCode })
        .returning({ id: households.id });

      if (household) {
        await tx.insert(householdMembers).values({
          householdId: household.id,
          userId: user.id,
          role: "owner",
        });
        return household;
      }
    }
    return null;
  });

  if (!created) {
    return { error: "Couldn't create the household. Please try again.", value };
  }

  await setActiveHouseholdCookie(created.id);
  redirect("/inventory");
}

export async function joinHousehold(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser();
  const value = formString(formData, "code");
  const parsed = inviteCode.safeParse(value);
  if (!parsed.success) return { error: firstIssue(parsed.error), value };

  const [household] = await db
    .select({ id: households.id })
    .from(households)
    .where(eq(households.inviteCode, parsed.data))
    .limit(1);

  if (!household) return { error: "No household found with that code.", value };

  await ensureProfile(db, user.id);
  const [inserted] = await db
    .insert(householdMembers)
    .values({ householdId: household.id, userId: user.id, role: "member" })
    .onConflictDoNothing()
    .returning({ householdId: householdMembers.householdId });

  if (!inserted) return { error: "You're already in this household.", value };

  await setActiveHouseholdCookie(household.id);
  redirect("/inventory");
}

// ------------------------------------------------------------------ switcher

export async function switchHousehold(id: string): Promise<FormState> {
  const user = await requireUser();
  const parsed = householdId.safeParse(id);
  if (!parsed.success) return { error: firstIssue(parsed.error) };

  const membership = await getMembership(user.id, parsed.data);
  if (!membership) return { error: "You're not a member of that household." };

  await setActiveHouseholdCookie(parsed.data);
  refresh();
  return {};
}

// ------------------------------------------------------------------ settings

export async function renameHousehold(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireUser();
  const id = householdId.safeParse(formString(formData, "householdId"));
  const name = householdName.safeParse(formString(formData, "name"));
  if (!id.success) return { error: firstIssue(id.error) };
  if (!name.success) return { error: firstIssue(name.error) };

  const membership = await getMembership(user.id, id.data);
  if (!membership) return { error: "You're not a member of that household." };
  if (membership.role !== "owner") {
    return { error: "Only the owner can rename the household." };
  }

  await db
    .update(households)
    .set({ name: name.data })
    .where(eq(households.id, id.data));

  refresh();
  return { success: "Name saved." };
}

export async function regenerateInviteCode(id: string): Promise<FormState> {
  const user = await requireUser();
  const parsed = householdId.safeParse(id);
  if (!parsed.success) return { error: firstIssue(parsed.error) };

  const membership = await getMembership(user.id, parsed.data);
  if (!membership) return { error: "You're not a member of that household." };
  if (membership.role !== "owner") {
    return { error: "Only the owner can generate a new code." };
  }

  for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt++) {
    try {
      await db
        .update(households)
        .set({ inviteCode: generateInviteCode() })
        .where(eq(households.id, parsed.data));
      refresh();
      return { success: "New code generated. The old one no longer works." };
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // Code collision: try again with a fresh code.
    }
  }
  return { error: "Couldn't generate a new code. Please try again." };
}

export async function leaveHousehold(id: string): Promise<FormState> {
  const user = await requireUser();
  const parsed = householdId.safeParse(id);
  if (!parsed.success) return { error: firstIssue(parsed.error) };

  const result = await db.transaction(async (tx) => {
    // Lock the household row so two members leaving at once can't both
    // think they're "not the last one" or skip the ownership hand-off.
    const [locked] = await tx
      .select({ id: households.id })
      .from(households)
      .where(eq(households.id, parsed.data))
      .for("update");
    if (!locked) return { ok: false as const };

    const [removed] = await tx
      .delete(householdMembers)
      .where(
        and(
          eq(householdMembers.householdId, parsed.data),
          eq(householdMembers.userId, user.id),
        ),
      )
      .returning({ role: householdMembers.role });
    if (!removed) return { ok: false as const };

    const [{ remaining }] = await tx
      .select({ remaining: sql<number>`count(*)::int` })
      .from(householdMembers)
      .where(eq(householdMembers.householdId, parsed.data));

    if (remaining === 0) {
      // Last member out: delete the household. The on_household_member_deleted
      // trigger (drizzle/0003) has already done this; kept so the intent is
      // explicit here.
      await tx.delete(households).where(eq(households.id, parsed.data));
      return { ok: true as const };
    }

    // The trigger has also already handed over ownership if needed, so this
    // finds another owner and skips; kept so the intent is explicit here.
    if (removed.role === "owner") {
      const [otherOwner] = await tx
        .select({ userId: householdMembers.userId })
        .from(householdMembers)
        .where(
          and(
            eq(householdMembers.householdId, parsed.data),
            eq(householdMembers.role, "owner"),
          ),
        )
        .limit(1);

      if (!otherOwner) {
        // Hand ownership to the longest-standing member.
        const [successor] = await tx
          .select({ userId: householdMembers.userId })
          .from(householdMembers)
          .where(
            and(
              eq(householdMembers.householdId, parsed.data),
              ne(householdMembers.userId, user.id),
            ),
          )
          .orderBy(asc(householdMembers.joinedAt), asc(householdMembers.userId))
          .limit(1);

        if (successor) {
          await tx
            .update(householdMembers)
            .set({ role: "owner" })
            .where(
              and(
                eq(householdMembers.householdId, parsed.data),
                eq(householdMembers.userId, successor.userId),
              ),
            );
        }
      }
    }

    return { ok: true as const };
  });

  if (!result.ok) return { error: "You're not a member of that household." };

  // Switch to another household, or onboarding if none are left.
  const [next] = await getUserHouseholds(user.id);
  await setActiveHouseholdCookie(next?.id ?? null);
  redirect(next ? "/inventory" : "/onboarding");
}
