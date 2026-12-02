import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { Suspense } from "react";

import { FreshOnReturn } from "@/components/fresh-on-return";
import { requireActiveHousehold } from "@/lib/household";

import { ReceiptUpload } from "./receipt-upload";

export const metadata: Metadata = { title: "Scan receipt · FoodSense" };

export default function ReceiptPage() {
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
        <h1 className="text-2xl font-bold tracking-tight">Scan receipt</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Take a photo of the whole receipt, flat and in good light. We&apos;ll read the items
          for you.
        </p>
      </div>
      <Suspense fallback={<div className="h-40 animate-pulse rounded-xl bg-muted" aria-hidden="true" />}>
        <ReceiptUploadLoader />
      </Suspense>
    </div>
  );
}

async function ReceiptUploadLoader() {
  // Membership is verified inside requireActiveHousehold().
  const household = await requireActiveHousehold();
  // Each visit starts fresh (not on "Starting to read it…" from the last receipt).
  return (
    <FreshOnReturn>
      <ReceiptUpload householdId={household.id} />
    </FreshOnReturn>
  );
}
