import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { Suspense } from "react";
import { z } from "zod";

import { ItemForm } from "@/components/item-form";
import { requireUser } from "@/lib/auth";
import { getHouseholdMembers } from "@/lib/household";
import { getCategories } from "@/lib/inventory";
import { getHouseholdShelfLife } from "@/lib/expiry-server";
import { getItemForUser } from "@/lib/item-access";

export const metadata: Metadata = { title: "Edit item · FoodSense" };

export default function EditItemPage({ params }: PageProps<"/inventory/[id]/edit">) {
  return (
    <div className="space-y-4">
      <div>
        <Link
          href="/inventory"
          className="-ml-1 inline-flex items-center gap-0.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <ChevronLeft className="size-4" aria-hidden="true" />
          Inventory
        </Link>
        <h1 className="text-2xl font-bold tracking-tight">Edit item</h1>
      </div>
      {/* params is request data: read it inside the boundary (Cache Components). */}
      <Suspense fallback={<FormSkeleton />}>
        <EditItemLoader params={params} />
      </Suspense>
    </div>
  );
}

async function EditItemLoader({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();

  const user = await requireUser();
  // Checks the user belongs to the item's own household.
  const item = await getItemForUser(user.id, id);
  if (!item || item.status !== "active") notFound();

  const [categories, shelfLife, members] = await Promise.all([
    getCategories(),
    getHouseholdShelfLife(item.householdId),
    getHouseholdMembers(item.householdId),
  ]);

  return (
    <ItemForm
      mode="edit"
      // Remount with fresh values when the item changes (e.g. after a conflict).
      key={item.version}
      item={{
        id: item.id,
        version: item.version,
        name: item.name,
        categorySlug: item.categorySlug,
        quantity: item.quantity,
        unit: item.unit,
        location: item.location,
        purchaseDate: item.purchaseDate,
        expiryDate: item.expiryDate,
        expirySource: item.expirySource,
        ownerId: item.ownerId,
        priceCents: item.priceCents,
      }}
      categories={categories}
      shelfLife={shelfLife}
      members={members.map((m) => ({
        id: m.userId,
        name: (m.displayName ?? "Unnamed member") + (m.userId === user.id ? " (you)" : ""),
      }))}
    />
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
