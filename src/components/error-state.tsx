"use client";

import Link from "next/link";
import { AlertCircle, RotateCcw } from "lucide-react";
import { useEffect, useTransition } from "react";

import { Button } from "@/components/ui/button";

/**
 * Shared fallback for the error.tsx boundaries: a plain message, "Try again"
 * (re-fetches and re-renders the failed part) and a way back to the
 * inventory. Never shows the error's text: in production server errors only
 * carry a digest, and in development the message may be technical.
 */
export function ErrorState({ error, retry }: { error: unknown; retry: () => void }) {
  const [retrying, startRetry] = useTransition();

  useEffect(() => {
    // Shows in the browser console (and the digest matches the server log).
    console.error("[FoodSense] page error", error);
  }, [error]);

  return (
    <div className="flex flex-col items-center rounded-xl border px-6 py-10 text-center" role="alert">
      <AlertCircle className="size-8 text-destructive" aria-hidden="true" />
      <p className="mt-3 text-lg font-semibold">Something went wrong</p>
      <p className="mt-1 text-sm text-muted-foreground">
        This page couldn&apos;t load. It&apos;s usually a brief connection problem. Please try again.
      </p>
      <div className="mt-5 flex w-full max-w-xs flex-col gap-2">
        <Button
          size="lg"
          className="h-12 text-base"
          disabled={retrying}
          onClick={() => startRetry(() => retry())}
        >
          <RotateCcw className="size-4" aria-hidden="true" />
          Try again
        </Button>
        <Button
          size="lg"
          variant="outline"
          className="h-12 text-base"
          nativeButton={false}
          render={<Link href="/inventory" />}
        >
          Go to inventory
        </Button>
      </div>
    </div>
  );
}
