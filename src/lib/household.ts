import "server-only";

import { and, asc, desc, eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";

import { db } from "@/db";
import {
  householdMembers,
  households,
  profiles,
  type HouseholdRole,
} from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";

// Data access for households. Every function here takes the user id from the
// verified session (or from a caller that already verified it). Never trust a
// household id from the client without checking membership.

export const ACTIVE_HOUSEHOLD_COOKIE = "active_household_id";

export type UserHousehold = {
  id: string;
  name: string;
  role: HouseholdRole;
  joinedAt: Date;
};

export type ActiveHousehold = UserHousehold & {
  inviteCode: string;
  userId: string;
};

// All households the user belongs to, most recently joined first.
export async function getUserHouseholds(userId: string): Promise<UserHousehold[]> {
  return db
    .select({
      id: households.id,
      name: households.name,
      role: householdMembers.role,
      joinedAt: householdMembers.joinedAt,
    })
    .from(householdMembers)
    .innerJoin(households, eq(households.id, householdMembers.householdId))
    .where(eq(householdMembers.userId, userId))
    .orderBy(desc(householdMembers.joinedAt), asc(households.name));
}

// The user's membership in one household, or null if they aren't a member.
// Use this to authorize any household-scoped action.
export async function getMembership(userId: string, householdId: string) {
  const [row] = await db
    .select({
      householdId: households.id,
      name: households.name,
      inviteCode: households.inviteCode,
      role: householdMembers.role,
      joinedAt: householdMembers.joinedAt,
    })
    .from(householdMembers)
    .innerJoin(households, eq(households.id, householdMembers.householdId))
    .where(
      and(
        eq(householdMembers.userId, userId),
        eq(householdMembers.householdId, householdId),
      ),
    )
    .limit(1);
  return row ?? null;
}

// The household the user is currently working in, or null if they have none.
// Reads the active_household_id cookie and verifies membership; falls back to
// the most recently joined household if the cookie is missing or stale.
// Deduped per request. Reads cookies, so render callers inside <Suspense>.
export const getActiveHousehold = cache(
  async (): Promise<ActiveHousehold | null> => {
    const user = await getCurrentUser();
    if (!user) return null;

    const cookieStore = await cookies();
    const selectedId = cookieStore.get(ACTIVE_HOUSEHOLD_COOKIE)?.value;

    if (selectedId && isUuid(selectedId)) {
      const membership = await getMembership(user.id, selectedId);
      if (membership) {
        return {
          id: membership.householdId,
          name: membership.name,
          inviteCode: membership.inviteCode,
          role: membership.role,
          joinedAt: membership.joinedAt,
          userId: user.id,
        };
      }
    }

    // Cookie missing or invalid: use the most recently joined household.
    // (Server Components can't set cookies; the next switch/create/join fixes it.)
    const [latest] = await db
      .select({
        id: households.id,
        name: households.name,
        inviteCode: households.inviteCode,
        role: householdMembers.role,
        joinedAt: householdMembers.joinedAt,
      })
      .from(householdMembers)
      .innerJoin(households, eq(households.id, householdMembers.householdId))
      .where(eq(householdMembers.userId, user.id))
      .orderBy(desc(householdMembers.joinedAt))
      .limit(1);

    return latest ? { ...latest, userId: user.id } : null;
  },
);

// Like getActiveHousehold(), but sends logged-out users to /login and users
// without a household to /onboarding.
export async function requireActiveHousehold(): Promise<ActiveHousehold> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const household = await getActiveHousehold();
  if (!household) redirect("/onboarding");
  return household;
}

export type HouseholdMemberRow = {
  userId: string;
  displayName: string | null;
  role: HouseholdRole;
  joinedAt: Date;
};

// Members of a household, owners first, then by join date. Only call this
// with a household id whose membership you've already verified.
export async function getHouseholdMembers(
  householdId: string,
): Promise<HouseholdMemberRow[]> {
  return db
    .select({
      userId: householdMembers.userId,
      displayName: profiles.displayName,
      role: householdMembers.role,
      joinedAt: householdMembers.joinedAt,
    })
    .from(householdMembers)
    .innerJoin(profiles, eq(profiles.id, householdMembers.userId))
    .where(eq(householdMembers.householdId, householdId))
    .orderBy(asc(householdMembers.role), asc(householdMembers.joinedAt));
}

// Writes the active household cookie. Only callable from Server Actions or
// Route Handlers (Server Components can't set cookies).
export async function setActiveHouseholdCookie(householdId: string | null) {
  const cookieStore = await cookies();
  if (!householdId) {
    cookieStore.delete(ACTIVE_HOUSEHOLD_COOKIE);
    return;
  }
  cookieStore.set(ACTIVE_HOUSEHOLD_COOKIE, householdId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 365, // 1 year
  });
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: string) {
  return UUID_RE.test(value);
}
