"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import { useEffect, useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import type { HouseholdShelfLife } from "@/lib/adaptive-expiry";
import { isScanSettled, STUCK_SCAN_MS, type FridgeScanView } from "@/lib/fridge-scan";
import { cancelFridgeScan, getFridgeScanStatus, retryFridgeScan } from "@/lib/fridge-scan-actions";
import type { CategoryOption } from "@/lib/inventory";

import { FridgeReview } from "./fridge-review";

const POLL_MS = 1000;
/** After this long, "Looking…" explains the wait. */
const SLOW_AFTER_MS = 20_000;

/**
 * Shows a fridge scan while it's being read (polling about once a second),
 * then the review screen, or what was done once confirmed. Same pattern as
 * the receipt page (receipt-status.tsx).
 */
export function FridgeStatus({
  initial,
  categories,
  shelfLife,
}: {
  initial: FridgeScanView;
  categories: CategoryOption[];
  shelfLife: HouseholdShelfLife;
}) {
  const router = useRouter();
  const [view, setView] = useState(initial);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pending, startAction] = useTransition();
  const settled = isScanSettled(view.status);

  useEffect(() => {
    if (settled) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const next = await getFridgeScanStatus({ scanId: view.id });
        if (cancelled) return;
        if (next) setView(next);
        if (!next || !isScanSettled(next.status)) timer = setTimeout(poll, POLL_MS);
      } catch {
        if (!cancelled) timer = setTimeout(poll, POLL_MS * 3);
      }
    };
    timer = setTimeout(poll, POLL_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [settled, view.id]);

  const [slow, setSlow] = useState(false);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    if (settled) return;
    const slowTimer = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    const stuckTimer = setTimeout(() => setStuck(true), STUCK_SCAN_MS + 2_000);
    return () => {
      clearTimeout(slowTimer);
      clearTimeout(stuckTimer);
    };
  }, [settled]);

  function tryAgain() {
    setSlow(false);
    setStuck(false);
    setActionError(null);
    startAction(async () => {
      const result = await retryFridgeScan({ scanId: view.id });
      if (result.ok) setView({ ...view, status: "uploaded", error: null });
      else setActionError(result.error);
    });
  }

  function discard() {
    setActionError(null);
    startAction(async () => {
      const result = await cancelFridgeScan({ scanId: view.id });
      if (result.ok) router.push("/add/fridge");
      else setActionError(result.error);
    });
  }

  if (view.status === "uploaded" || view.status === "processing") {
    return (
      <div className="flex flex-col items-center rounded-xl border px-6 py-12 text-center" role="status">
        <Loader2 className="size-8 animate-spin text-primary" aria-hidden="true" />
        <p className="mt-4 text-lg font-semibold">Looking at your photo…</p>
        {slow ? (
          <>
            <p className="mt-1 text-sm text-muted-foreground">
              This is taking longer than usual. The photo reader may be busy, so we&apos;re trying
              again. You can leave this page; it keeps going.
            </p>
            <div className="mt-4 flex w-full max-w-xs flex-col gap-2">
              {stuck && (
                <Button className="h-11" onClick={tryAgain} disabled={pending}>
                  {pending && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                  Try again
                </Button>
              )}
              {actionError && <p className="text-sm text-destructive">{actionError}</p>}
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
        <Button size="lg" className="h-12 text-base" nativeButton={false} render={<Link href="/add/fridge" />}>
          Take a new photo
        </Button>
      </Problem>
    );
  }

  if (view.status === "failed") {
    return (
      <Problem message={view.error ?? "Something went wrong while reading this photo."}>
        <Button size="lg" className="h-12 text-base" nativeButton={false} render={<Link href="/add/fridge" />}>
          Take a new photo
        </Button>
        <Button size="lg" variant="outline" className="h-12 text-base" onClick={tryAgain} disabled={pending}>
          {pending && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
          Try this photo again
        </Button>
        <Button size="lg" variant="ghost" className="h-12 text-base" onClick={discard} disabled={pending}>
          Discard
        </Button>
        {actionError && <p className="text-sm text-destructive">{actionError}</p>}
      </Problem>
    );
  }

  if (view.status === "cancelled") {
    return (
      <Problem message="You discarded this scan, and its photo has been deleted.">
        <Button size="lg" className="h-12 text-base" nativeButton={false} render={<Link href="/add/fridge" />}>
          Scan again
        </Button>
      </Problem>
    );
  }

  if (view.status === "confirmed") return <Confirmed view={view} />;

  return (
    <FridgeReview
      view={view}
      categories={categories}
      shelfLife={shelfLife}
      onConfirmed={() => setView((current) => ({ ...current, status: "confirmed" }))}
      onRefresh={() => {
        void getFridgeScanStatus({ scanId: view.id })
          .then((next) => {
            if (next) setView(next);
          })
          .catch(() => undefined);
      }}
      onDiscard={discard}
      discarding={pending}
    />
  );
}

function Problem({ message, children }: { message: string; children: React.ReactNode }) {
  return (
    <div className="space-y-4 rounded-xl border px-4 py-6">
      <div className="flex flex-col items-center text-center">
        <AlertCircle className="size-8 text-destructive" aria-hidden="true" />
        <p className="mt-3 font-semibold">We couldn&apos;t use this photo</p>
        <p className="mt-1 text-sm text-muted-foreground">{message}</p>
      </div>
      <div className="flex flex-col gap-2">{children}</div>
    </div>
  );
}

function Confirmed({ view }: { view: FridgeScanView }) {
  const result = view.result;
  const removed = result ? result.used + result.wasted : 0;
  return (
    <div className="space-y-4 rounded-xl border px-4 py-6 text-center" role="status">
      <CheckCircle2 className="mx-auto size-10 text-primary" aria-hidden="true" />
      <div>
        <p className="text-lg font-semibold">
          {result
            ? `Added ${result.added} · removed ${removed}`
            : "Your inventory is up to date"}
        </p>
        <p className="mt-1 text-sm text-muted-foreground">The photo is deleted now that it&apos;s reviewed.</p>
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
          render={<Link href="/add/fridge" />}
        >
          Scan another shelf
        </Button>
      </div>
    </div>
  );
}
