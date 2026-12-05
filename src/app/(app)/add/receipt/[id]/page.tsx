import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { Suspense } from "react";
import { z } from "zod";

import { requireUser } from "@/lib/auth";
import { getHouseholdShelfLife } from "@/lib/expiry-server";
import { getCategories } from "@/lib/inventory";
import { getReceiptForUser, getReceiptView } from "@/lib/receipts-server";

import { ReceiptStatus } from "./receipt-status";

export const metadata: Metadata = { title: "Receipt · FoodSense" };

export default function ReceiptDetailPage({ params }: PageProps<"/add/receipt/[id]">) {
  return (
    <div className="space-y-4">
      <div>
        <Link
          href="/add/receipt"
          className="-ml-1 inline-flex items-center gap-0.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <ChevronLeft className="size-4" aria-hidden="true" />
          Scan receipt
        </Link>
        <h1 className="text-2xl font-bold tracking-tight">Check your receipt</h1>
      </div>
      {/* params is request data: read it inside the boundary (Cache Components). */}
      <Suspense fallback={<div className="h-40 animate-pulse rounded-xl bg-muted" aria-hidden="true" />}>
        <ReceiptLoader params={params} />
      </Suspense>
    </div>
  );
}

async function ReceiptLoader({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();

  const user = await requireUser();
  // Only receipts from the user's own households (membership checked in the query).
  const [receipt, view, categories] = await Promise.all([
    getReceiptForUser(user.id, id),
    getReceiptView(user.id, id),
    getCategories(),
  ]);
  if (!receipt || !view) notFound();
  // The receipt's OWN household's rules (its items go there), base + learned.
  const shelfLife = await getHouseholdShelfLife(receipt.householdId);

  return <ReceiptStatus initial={view} categories={categories} shelfLife={shelfLife} />;
}
