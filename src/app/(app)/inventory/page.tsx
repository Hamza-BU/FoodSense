import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { Suspense } from "react";

import { requireActiveHousehold } from "@/lib/household";
import { getActiveItems, getShelfLifeTable } from "@/lib/inventory";

import { InventoryList, InventoryListSkeleton } from "./inventory-list";

export const metadata: Metadata = { title: "Inventory · FoodSense" };

export default function InventoryPage() {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold tracking-tight">Expiring soon</h1>
      <Suspense fallback={<InventoryListSkeleton />}>
        <InventoryItems />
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

async function InventoryItems() {
  // Only items in a household the user is verified to belong to.
  const household = await requireActiveHousehold();
  const [items, shelfLife] = await Promise.all([
    getActiveItems(household.id),
    getShelfLifeTable(),
  ]);
  return <InventoryList items={items} shelfLife={shelfLife} />;
}
