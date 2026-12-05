import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { Suspense } from "react";

import { FreshOnReturn } from "@/components/fresh-on-return";
import { ItemForm } from "@/components/item-form";
import { getHouseholdMembers, requireActiveHousehold } from "@/lib/household";
import { getCategories } from "@/lib/inventory";
import { getHouseholdShelfLife } from "@/lib/expiry-server";

export const metadata: Metadata = { title: "Add manually · FoodSense" };

export default function ManualAddPage() {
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
        <h1 className="text-2xl font-bold tracking-tight">Add manually</h1>
      </div>
      <Suspense fallback={<FormSkeleton />}>
        <ManualAddLoader />
      </Suspense>
    </div>
  );
}

async function ManualAddLoader() {
  // Membership is verified inside requireActiveHousehold(); only then do we
  // load this household's members.
  const household = await requireActiveHousehold();
  const [categories, shelfLife, members] = await Promise.all([
    getCategories(),
    getHouseholdShelfLife(household.id),
    getHouseholdMembers(household.id),
  ]);

  return (
    // Each visit starts fresh (no "Added Milk" screen or old values).
    <FreshOnReturn>
      <ItemForm
        mode="add"
        householdId={household.id}
        categories={categories}
        shelfLife={shelfLife}
        members={members.map((m) => ({
          id: m.userId,
          name:
            (m.displayName ?? "Unnamed member") +
            (m.userId === household.userId ? " (you)" : ""),
        }))}
      />
    </FreshOnReturn>
  );
}

function FormSkeleton() {
  return (
    <div className="space-y-4" aria-hidden="true">
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <div key={i} className="h-16 animate-pulse rounded-xl bg-muted" />
      ))}
    </div>
  );
}
