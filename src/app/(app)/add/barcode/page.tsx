import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { Suspense } from "react";

import { FreshOnReturn } from "@/components/fresh-on-return";
import { getHouseholdMembers, requireActiveHousehold } from "@/lib/household";
import { getCategories } from "@/lib/inventory";
import { getHouseholdShelfLife } from "@/lib/expiry-server";

import { BarcodeAdd } from "./barcode-add";

export const metadata: Metadata = { title: "Scan barcode · FoodSense" };

export default function BarcodePage() {
  return (
    <div className="space-y-4">
      <div>
        <Link
          href="/add"
          className="-ml-1 inline-flex items-center gap-0.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <ChevronLeft className="size-4" aria-hidden="true" />
          Add food
        </Link>
        <h1 className="text-2xl font-bold tracking-tight">Scan barcode</h1>
      </div>
      <Suspense fallback={<div className="h-40 animate-pulse rounded-xl bg-muted" aria-hidden="true" />}>
        <BarcodeLoader />
      </Suspense>
    </div>
  );
}

async function BarcodeLoader() {
  // Membership is verified inside requireActiveHousehold().
  const household = await requireActiveHousehold();
  const [categories, shelfLife, members] = await Promise.all([
    getCategories(),
    getHouseholdShelfLife(household.id),
    getHouseholdMembers(household.id),
  ]);

  // Each visit starts fresh (no last-scanned product).
  return (
    <FreshOnReturn>
      <BarcodeAdd
        formData={{
          householdId: household.id,
          categories,
          shelfLife,
          members: members.map((m) => ({
            id: m.userId,
            name:
              (m.displayName ?? "Unnamed member") +
              (m.userId === household.userId ? " (you)" : ""),
          })),
        }}
      />
    </FreshOnReturn>
  );
}
