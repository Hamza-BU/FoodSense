import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { Suspense } from "react";

import { FreshOnReturn } from "@/components/fresh-on-return";
import { requireActiveHousehold } from "@/lib/household";

import { FridgeUpload } from "./fridge-upload";

export const metadata: Metadata = { title: "Scan a shelf · FoodSense" };

export default function FridgeScanPage() {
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
        <h1 className="text-2xl font-bold tracking-tight">Scan a shelf</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Snap a shelf in your fridge, freezer or pantry and we&apos;ll suggest what to add, and what might be gone. You check
          everything before anything changes.
        </p>
      </div>
      <Suspense fallback={<div className="h-56 animate-pulse rounded-xl bg-muted" aria-hidden="true" />}>
        <FridgeUploadLoader />
      </Suspense>
    </div>
  );
}

async function FridgeUploadLoader() {
  // Membership is verified inside requireActiveHousehold().
  const household = await requireActiveHousehold();
  return (
    <FreshOnReturn>
      <FridgeUpload householdId={household.id} />
    </FreshOnReturn>
  );
}
