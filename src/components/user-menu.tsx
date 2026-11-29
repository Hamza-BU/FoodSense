import { eq } from "drizzle-orm";

import { db } from "@/db";
import { profiles } from "@/db/schema";
import { requireUser } from "@/lib/auth";

import { LogOutButton } from "./log-out-button";

// Header right side: the user's display name + a visible Log out button.
// Reads cookies, so render it inside <Suspense>.
export async function UserMenu() {
  // Also acts as a second line of defense behind the proxy redirect.
  const user = await requireUser();

  const [profile] = await db
    .select({ displayName: profiles.displayName })
    .from(profiles)
    .where(eq(profiles.id, user.id))
    .limit(1);

  const displayName =
    profile?.displayName ?? user.email?.split("@")[0] ?? "Account";

  return (
    <div className="flex min-w-0 items-center gap-2">
      <span
        className="min-w-0 truncate text-sm font-medium text-muted-foreground"
        title={user.email ?? undefined}
      >
        {displayName}
      </span>
      <LogOutButton />
    </div>
  );
}

export function UserMenuSkeleton() {
  return (
    <div className="flex items-center gap-2" aria-hidden="true">
      <div className="h-4 w-16 animate-pulse rounded bg-muted" />
      <div className="h-9 w-24 animate-pulse rounded-md bg-muted" />
    </div>
  );
}
