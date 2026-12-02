import Link from "next/link";
import { SearchX } from "lucide-react";

import { Button } from "@/components/ui/button";

// Unknown URLs, and notFound() from pages (e.g. a receipt or item that doesn't
// exist or belongs to another household; the two look the same on purpose).
export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md items-center px-4">
      <div className="flex w-full flex-col items-center rounded-xl border px-6 py-10 text-center">
        <SearchX className="size-8 text-muted-foreground" aria-hidden="true" />
        <h1 className="mt-3 text-lg font-semibold">We couldn&apos;t find that</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          It may have been deleted, or it belongs to a household you&apos;re not in.
        </p>
        <Button
          size="lg"
          className="mt-5 h-12 w-full max-w-xs text-base"
          nativeButton={false}
          render={<Link href="/inventory" />}
        >
          Go to inventory
        </Button>
      </div>
    </main>
  );
}
