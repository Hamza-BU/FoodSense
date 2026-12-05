"use client";

import Link from "next/link";
import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import { useEffect, useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { getReceiptStatus, retryReceipt } from "@/lib/receipt-actions";
import type { CategoryOption } from "@/lib/inventory";
import type { HouseholdShelfLife } from "@/lib/adaptive-expiry";
import { isReceiptSettled, STUCK_READING_MS, type ReceiptView } from "@/lib/receipts";

import { ReceiptReview } from "./receipt-review";

const POLL_MS = 1000;
/** After this long, "Reading…" explains the wait. */
const SLOW_AFTER_MS = 20_000;

/**
 * Shows a receipt while it's being read (polling about once a second), then
 * the review screen (ReceiptReview), or what was added once confirmed.
 */
export function ReceiptStatus({
  initial,
  categories,
  shelfLife,
}: {
  initial: ReceiptView;
  categories: CategoryOption[];
  shelfLife: HouseholdShelfLife;
}) {
  const [view, setView] = useState(initial);
  const [retryError, setRetryError] = useState<string | null>(null);
  const [retrying, startRetry] = useTransition();
  const settled = isReceiptSettled(view.status);

  useEffect(() => {
    if (settled) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const next = await getReceiptStatus({ receiptId: view.id });
        if (cancelled) return;
        if (next) setView(next);
        if (!next || !isReceiptSettled(next.status)) timer = setTimeout(poll, POLL_MS);
      } catch {
        // Offline for a moment: keep trying, a little slower.
        if (!cancelled) timer = setTimeout(poll, POLL_MS * 3);
      }
    };
    timer = setTimeout(poll, POLL_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [settled, view.id]);

  // Reading normally takes 5–10 s. If it's still going after 20 s, the AI
  // service is probably busy and the job is retrying: say so, and offer a way out.
  // After STUCK_READING_MS (the server's limit too), offer "Try again": the
  // job may have been lost (e.g. sent while the job runner was down).
  const [slow, setSlow] = useState(false);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    if (settled) return;
    const slowTimer = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    const stuckTimer = setTimeout(() => setStuck(true), STUCK_READING_MS + 2_000);
    return () => {
      clearTimeout(slowTimer);
      clearTimeout(stuckTimer);
    };
  }, [settled]);

  function tryAgain() {
    setSlow(false);
    setStuck(false);
    setRetryError(null);
    startRetry(async () => {
      const result = await retryReceipt({ receiptId: view.id });
      if (result.ok) setView({ ...view, status: "uploaded", error: null });
      else setRetryError(result.error);
    });
  }

  if (view.status === "uploaded" || view.status === "processing") {
    return (
      <div
        className="flex flex-col items-center rounded-xl border px-6 py-12 text-center"
        role="status"
      >
        <Loader2 className="size-8 animate-spin text-primary" aria-hidden="true" />
        <p className="mt-4 text-lg font-semibold">Reading your receipt…</p>
        {slow ? (
          <>
            <p className="mt-1 text-sm text-muted-foreground">
              This is taking longer than usual. The reading service may be busy, so we&apos;re
              trying again. You can leave this page; the receipt keeps reading.
            </p>
            <div className="mt-4 flex w-full max-w-xs flex-col gap-2">
              {stuck && (
                <Button className="h-11" onClick={tryAgain} disabled={retrying}>
                  {retrying && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                  Try again
                </Button>
              )}
              <Button
                variant="outline"
                className="h-11"
                nativeButton={false}
                render={<Link href="/add/manual" />}
              >
                Add manually instead
              </Button>
              {retryError && <p className="text-sm text-destructive">{retryError}</p>}
            </div>
          </>
        ) : (
          <p className="mt-1 text-sm text-muted-foreground">This usually takes a few seconds.</p>
        )}
      </div>
    );
  }

  if (view.status === "uploading") {
    return (
      <Problem message="This photo didn't finish uploading. Please take it again.">
        <Button size="lg" className="h-12 text-base" nativeButton={false} render={<Link href="/add/receipt" />}>
          Take a new photo
        </Button>
      </Problem>
    );
  }

  if (view.status === "failed") {
    return (
      <Problem message={view.error ?? "Something went wrong while reading this receipt."}>
        <Button size="lg" className="h-12 text-base" onClick={tryAgain} disabled={retrying}>
          {retrying && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
          Try again
        </Button>
        <Button
          size="lg"
          variant="outline"
          className="h-12 text-base"
          nativeButton={false}
          render={<Link href="/add/manual" />}
        >
          Add manually instead
        </Button>
        {retryError && <p className="text-sm text-destructive">{retryError}</p>}
      </Problem>
    );
  }

  if (view.status === "confirmed") return <Confirmed view={view} />;

  return (
    <ReceiptReview
      view={view}
      categories={categories}
      shelfLife={shelfLife}
      onConfirmed={({ count, storeName }) =>
        setView((current) => ({
          ...current,
          status: "confirmed",
          storeName,
          addedCount: count,
          confirmedAt: new Date().toISOString(),
        }))
      }
      onAlreadyConfirmed={() => {
        void getReceiptStatus({ receiptId: view.id })
          .then((next) => {
            if (next) setView(next);
          })
          .catch(() => undefined);
      }}
    />
  );
}

function Problem({ message, children }: { message: string; children: React.ReactNode }) {
  return (
    <div className="space-y-4 rounded-xl border px-4 py-6">
      <div className="flex flex-col items-center text-center">
        <AlertCircle className="size-8 text-destructive" aria-hidden="true" />
        <p className="mt-3 font-semibold">We couldn&apos;t read this receipt</p>
        <p className="mt-1 text-sm text-muted-foreground">{message}</p>
      </div>
      <div className="flex flex-col gap-2">{children}</div>
    </div>
  );
}

function Confirmed({ view }: { view: ReceiptView }) {
  const count = view.addedCount;
  return (
    <div className="space-y-4 rounded-xl border px-4 py-6 text-center" role="status">
      <CheckCircle2 className="mx-auto size-10 text-primary" aria-hidden="true" />
      <div>
        <p className="text-lg font-semibold">
          Added {count} {count === 1 ? "item" : "items"}
          {view.storeName ? ` from ${view.storeName}` : ""}
        </p>
        {view.confirmedAt && (
          <p className="mt-1 text-sm text-muted-foreground">
            On {new Date(view.confirmedAt).toLocaleDateString(undefined, { day: "numeric", month: "short" })}.
            The receipt photo is deleted once its items are added.
          </p>
        )}
      </div>
      <div className="flex flex-col gap-2">
        <Button size="lg" className="h-12 text-base" nativeButton={false} render={<Link href="/inventory" />}>
          Go to inventory
        </Button>
        <Button
          size="lg"
          variant="outline"
          className="h-12 text-base"
          nativeButton={false}
          render={<Link href="/add/receipt" />}
        >
          Scan another receipt
        </Button>
      </div>
    </div>
  );
}
