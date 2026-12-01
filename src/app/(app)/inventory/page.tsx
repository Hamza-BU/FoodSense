import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { Suspense } from "react";

import { InstallBanner } from "@/components/install-app";
import { requireUser } from "@/lib/auth";
import { getLatestDigest } from "@/lib/digest-server";
import { requireActiveHousehold } from "@/lib/household";
import {
  getActiveItems,
  getCategories,
  getLocationCounts,
  getShelfLifeTable,
} from "@/lib/inventory";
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
  // Only items in a household the user is verified to belong to. Search and
  // the location filter are applied in the database query.
  const [user, household] = await Promise.all([requireUser(), requireActiveHousehold()]);
  const [items, counts, categories, shelfLife, digest] = await Promise.all([
    getActiveItems(household.id, { q: params.q, loc: params.loc }),
    getLocationCounts(household.id, params.q),
    getCategories(),
    getShelfLifeTable(),
    // The banner compares its date with the device's today.
    getLatestDigest(user.id),
  ]);

  return (
    <InventoryView
      params={params}
      items={items}
      counts={counts}
      categories={categories}
      shelfLife={shelfLife}
      digest={digest}
    />
  );
}
