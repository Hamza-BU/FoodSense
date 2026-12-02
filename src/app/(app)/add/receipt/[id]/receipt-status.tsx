"use client";

import Link from "next/link";
import { AlertCircle, Loader2, ReceiptText } from "lucide-react";
import { useEffect, useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { formatCalendarDate } from "@/lib/expiry";
import { getReceiptStatus, retryReceipt } from "@/lib/receipt-actions";
import { isReceiptSettled, type ReceiptLineView, type ReceiptView } from "@/lib/receipts";
import { cn } from "@/lib/utils";

import { formatQuantity } from "../../../inventory/format";

const POLL_MS = 1000;
/** Lines below this confidence get a "check this" note. */
const LOW_CONFIDENCE = 0.6;

/**
 * Shows a receipt while it's being read (polling about once a second), then
 * its lines as a read-only preview. Reviewing and adding to the inventory is
 * the next step.
 */
export function ReceiptStatus({ initial }: { initial: ReceiptView }) {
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

  function tryAgain() {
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
        <p className="mt-1 text-sm text-muted-foreground">This usually takes a few seconds.</p>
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

  return <ParsedReceipt view={view} />;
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

function formatPrice(cents: number): string {
  return (cents / 100).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function ParsedReceipt({ view }: { view: ReceiptView }) {
  const foodCount = view.lines.filter((line) => line.isFood).length;
  return (
    <div className="space-y-4 pb-24">
      <div className="flex items-start gap-3 rounded-xl border bg-card p-4">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
          <ReceiptText className="size-5" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <p className="truncate font-semibold">{view.storeName ?? "Unknown store"}</p>
          <p className="text-sm text-muted-foreground">
            {view.purchaseDate
              ? formatCalendarDate(view.purchaseDate, { day: "numeric", month: "short", year: "numeric" })
              : "Date not found"}
            {" · "}
            {foodCount} food {foodCount === 1 ? "item" : "items"}
          </p>
        </div>
      </div>

      <ul className="divide-y overflow-hidden rounded-xl border bg-card">
        {view.lines.map((line) => (
          <LineRow key={line.id} line={line} />
        ))}
      </ul>

      {/* Sticky above the tab bar; the review/confirm screen comes next. */}
      <div className="fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-30 mx-auto max-w-md px-4">
        <Button size="lg" className="h-12 w-full text-base shadow-lg" disabled>
          Review &amp; add (next step)
        </Button>
      </div>
    </div>
  );
}

function LineRow({ line }: { line: ReceiptLineView }) {
  return (
    <li className={cn("px-3 py-3", !line.isFood && "bg-muted/40 text-muted-foreground")}>
      <p className="truncate font-mono text-xs text-muted-foreground">{line.rawText}</p>
      <div className="mt-1 flex items-baseline justify-between gap-3">
        <p className={cn("min-w-0 truncate font-medium", !line.isFood && "font-normal")}>
          {line.name ?? <span className="italic">Unknown item</span>}
        </p>
        {line.priceCents !== null && (
          <span className="shrink-0 text-sm tabular-nums">{formatPrice(line.priceCents)}</span>
        )}
      </div>
      <p className="mt-0.5 text-sm text-muted-foreground">
        {line.isFood ? (
          <>
            {formatQuantity(line.quantity, line.unit)} · {line.categoryName ?? "No category"}
            {line.confidence < LOW_CONFIDENCE && (
              <span className="ml-1.5 text-amber-700 dark:text-amber-400">· check this</span>
            )}
          </>
        ) : (
          "Not food"
        )}
      </p>
    </li>
  );
}
