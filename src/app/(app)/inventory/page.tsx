import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { Suspense } from "react";

import { InstallBanner } from "@/components/install-app";
import { requireUser } from "@/lib/auth";
import { getLatestDigest } from "@/lib/digest-server";
import { getHouseholdMembers, requireActiveHousehold } from "@/lib/household";
import { getActiveItems, getCategories } from "@/lib/inventory";
import { getHouseholdShelfLife } from "@/lib/expiry-server";
import { parseInventoryParams } from "@/lib/inventory-view";

import { InventoryListSkeleton, InventoryView } from "./inventory-list";

export const metadata: Metadata = { title: "Inventory · FoodSense" };

// /inventory?view=expiring|location|category&loc=fridge|freezer|pantry&q=…
// See src/lib/inventory-view.ts.
export default function InventoryPage({ searchParams }: PageProps<"/inventory">) {
  return (
    <div className="space-y-2">
      <h1 className="text-2xl font-bold tracking-tight">Inventory</h1>
      <InstallBanner />
      {/* searchParams is request data: read it inside the boundary (Cache Components). */}
      <Suspense fallback={<InventoryListSkeleton />}>
        <InventoryContent searchParams={searchParams} />
      </Suspense>

      {/* Floating add button, above the bottom tab bar, inside the app column. */}
      <div className="pointer-events-none fixed inset-x-0 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-30 mx-auto flex max-w-md justify-end px-4">
        <Link
          href="/add/manual"
          aria-label="Add an item"
          className="pointer-events-auto flex size-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg transition-transform hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none active:scale-95"
        >
          <Plus className="size-7" aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}

async function InventoryContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = parseInventoryParams(await searchParams);
  // Only items in a household the user is verified to belong to. The search
  // is applied in the database query; the location filter and the chip counts
  // on the client (so they stay right as realtime changes arrive).
  const [user, household] = await Promise.all([requireUser(), requireActiveHousehold()]);
  const [items, members, categories, shelfLife, digest] = await Promise.all([
    getActiveItems(household.id, { q: params.q }),
    // Names for owners and for "who changed it" toasts.
    getHouseholdMembers(household.id),
    getCategories(),
    getHouseholdShelfLife(household.id),
    // The banner compares its date with the device's today.
    getLatestDigest(user.id),
  ]);

  return (
    <InventoryView
      // A new household starts a fresh list and realtime subscription.
      key={household.id}
      householdId={household.id}
      currentUserId={user.id}
      members={members.map((m) => ({ id: m.userId, name: m.displayName }))}
      params={params}
      items={items}
      categories={categories}
      shelfLife={shelfLife}
      digest={digest}
    />
  );
}
