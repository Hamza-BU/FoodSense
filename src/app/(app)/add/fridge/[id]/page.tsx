import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { Suspense } from "react";
import { z } from "zod";

import { requireUser } from "@/lib/auth";
import { getHouseholdShelfLife } from "@/lib/expiry-server";
import { getFridgeScanForUser, getFridgeScanView } from "@/lib/fridge-scan-server";
import { getCategories } from "@/lib/inventory";

import { FridgeStatus } from "./fridge-status";

export const metadata: Metadata = { title: "Fridge scan · FoodSense" };

export default function FridgeScanDetailPage({ params }: PageProps<"/add/fridge/[id]">) {
  return (
    <div className="space-y-4">
      <div>
        <Link
          href="/add/fridge"
          className="-ml-1 inline-flex items-center gap-0.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <ChevronLeft className="size-4" aria-hidden="true" />
          Scan fridge
        </Link>
        <h1 className="text-2xl font-bold tracking-tight">Check what we saw</h1>
      </div>
      {/* params is request data: read it inside the boundary (Cache Components). */}
      <Suspense fallback={<div className="h-40 animate-pulse rounded-xl bg-muted" aria-hidden="true" />}>
        <ScanLoader params={params} />
      </Suspense>
    </div>
  );
}

async function ScanLoader({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();

  const user = await requireUser();
  // Only scans from the user's own households (membership checked in the query).
  const [scan, view, categories] = await Promise.all([
    getFridgeScanForUser(user.id, id),
    getFridgeScanView(user.id, id),
    getCategories(),
  ]);
  if (!scan || !view) notFound();
  // The scan's OWN household's rules (its items go there), base + learned.
  const shelfLife = await getHouseholdShelfLife(scan.householdId);

  return <FridgeStatus initial={view} categories={categories} shelfLife={shelfLife} />;
}
