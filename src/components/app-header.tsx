import { eq } from "drizzle-orm";

import { db } from "@/db";
import { profiles } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { getUserHouseholds, requireActiveHousehold } from "@/lib/household";

import { HouseholdSwitcher } from "./household-switcher";
import { LogOutButton } from "./log-out-button";
import { TimezoneSync } from "./timezone-sync";

// Header contents for the (app) layout. Doubles as the app's gate:
// requireActiveHousehold() sends logged-out users to /login and users
// without a household to /onboarding. Reads cookies, so render it inside
// <Suspense>.
export async function AppHeaderContent() {
  const [user, active] = await Promise.all([
    requireUser(),
    requireActiveHousehold(),
  ]);

  const [households, [profile]] = await Promise.all([
    getUserHouseholds(user.id),
    db
      .select({ displayName: profiles.displayName, timezone: profiles.timezone })
      .from(profiles)
      .where(eq(profiles.id, user.id))
      .limit(1),
  ]);

  const displayName =
    profile?.displayName ?? user.email?.split("@")[0] ?? "Account";

  return (
    <>
      {profile && <TimezoneSync savedTimeZone={profile.timezone} />}
      <HouseholdSwitcher
        activeId={active.id}
        activeName={active.name}
        households={households.map(({ id, name, role }) => ({ id, name, role }))}
        displayName={displayName}
        email={user.email}
      />
      <div className="flex min-w-0 shrink-0 items-center gap-2">
        <span
          className="hidden max-w-28 truncate text-sm font-medium text-muted-foreground min-[380px]:inline"
          title={user.email ?? undefined}
        >
          {displayName}
        </span>
        <LogOutButton />
      </div>
    </>
  );
}

export function AppHeaderSkeleton() {
  return (
    <>
      <div className="h-6 w-32 animate-pulse rounded bg-muted" aria-hidden="true" />
      <div className="flex items-center gap-2" aria-hidden="true">
        <div className="h-4 w-14 animate-pulse rounded bg-muted" />
        <div className="h-9 w-24 animate-pulse rounded-md bg-muted" />
      </div>
    </>
  );
}
