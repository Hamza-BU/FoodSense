"use client";

import Image from "next/image";
import Link from "next/link";
import { Apple, Loader2, PackageSearch, WifiOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { FormMessage } from "@/components/form-parts";
import { ItemForm } from "@/components/item-form";
import { Button } from "@/components/ui/button";
import { useToday } from "@/hooks/use-today";
import {
  lookupBarcode,
  type BarcodeLookupResult,
  type PluInfo,
  type ProductInfo,
} from "@/lib/barcode-actions";
import type { CategoryOption } from "@/lib/inventory";
import type { HouseholdShelfLife } from "@/lib/adaptive-expiry";

export type BarcodeFormData = {
  householdId: string;
  categories: CategoryOption[];
  shelfLife: HouseholdShelfLife;
  members: { id: string; name: string }[];
};

/**
 * Barcode or produce code → lookup → prefilled add form. Reusable: give it a
 * code (typed now, from the camera scanner later) and it does the rest.
 * Produce PLU codes ("4011", or "94011" for organic) are looked up in our own
 * table only. Render it with `key={code}` so each code starts fresh.
 */
export function BarcodeLookupFlow({
  barcode,
  onScanAnother,
  formData,
  startedAt,
}: {
  barcode: string;
  /** Called by "Scan another" after saving, or "Try another" on errors. */
  onScanAnother: () => void;
  formData: BarcodeFormData;
  /** performance.now() when the code was scanned/typed (dev timing only). */
  startedAt?: number;
}) {
  const today = useToday();
  const [result, setResult] = useState<BarcodeLookupResult | null>(null);
  const [attempt, setAttempt] = useState(0);
  // One server call per lookup, even when React runs effects twice in dev.
  const pending = useRef<{ key: string; promise: Promise<BarcodeLookupResult> } | null>(null);

  useEffect(() => {
    // The predicted expiry needs the device's date (known after hydration).
    if (!today) return;
    const key = `${barcode}|${today}|${attempt}`;
    if (pending.current?.key !== key) {
      pending.current = {
        key,
        promise: lookupBarcode({ code: barcode, today }).catch(
          (): BarcodeLookupResult => ({ status: "unavailable", barcode }),
        ),
      };
    }
    let cancelled = false;
    void pending.current.promise.then((r) => !cancelled && setResult(r));
    return () => {
      cancelled = true;
    };
  }, [barcode, today, attempt]);

  // Development only: how long from scan (or typed code) to the saved item.
  const onAdded = () => {
    if (process.env.NODE_ENV === "development" && startedAt !== undefined) {
      console.log(`[FoodSense] scan → saved in ${Math.round(performance.now() - startedAt)} ms`);
    }
  };

  if (!result) {
    return (
      <div
        className="flex items-center gap-3 rounded-xl border p-4 text-sm text-muted-foreground"
        role="status"
      >
        <Loader2 className="size-5 animate-spin" aria-hidden="true" />
        Looking up {barcode}…
      </div>
    );
  }

  const scanAnother = { label: "Scan another", onClick: onScanAnother };

  switch (result.status) {
    case "invalid":
      return <FormMessage error={result.error} />;

    case "found":
      return (
        <div className="space-y-5">
          <ProductCard product={result.product} />
          <ItemForm
            mode="add"
            {...formData}
            prefill={{
              name: result.product.name,
              categorySlug: result.suggestion.categorySlug,
              location: result.suggestion.location,
              productBarcode: result.product.barcode,
            }}
            addAnother={scanAnother}
            onAdded={onAdded}
          />
        </div>
      );

    case "not_found":
      return (
        <div className="space-y-5">
          <div className="flex items-start gap-3 rounded-xl border bg-muted/40 p-4">
            <PackageSearch className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
            <div className="text-sm">
              <p className="font-medium">
                We don&apos;t know this product yet. Add it once and we&apos;ll remember it.
              </p>
              <p className="mt-0.5 text-muted-foreground">Barcode {result.barcode}</p>
            </div>
          </div>
          <ItemForm
            mode="add"
            {...formData}
            prefill={{ productBarcode: result.barcode }}
            addAnother={scanAnother}
            onAdded={onAdded}
          />
        </div>
      );

    case "plu_found":
      return (
        <div className="space-y-5">
          <PluCard plu={result.plu} />
          <ItemForm
            mode="add"
            {...formData}
            prefill={{
              name: result.plu.name,
              categorySlug: result.suggestion.categorySlug,
              location: result.suggestion.location,
              unit: "item",
            }}
            addAnother={scanAnother}
            onAdded={onAdded}
          />
        </div>
      );

    case "plu_not_found":
      return (
        <div className="space-y-5">
          <div className="flex items-start gap-3 rounded-xl border bg-muted/40 p-4">
            <Apple className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
            <div className="text-sm">
              <p className="font-medium">
                We don&apos;t know this produce code yet. Add it once and we&apos;ll remember it.
              </p>
              <p className="mt-0.5 text-muted-foreground">
                Produce code {result.organic ? `9${result.code} (organic)` : result.code}
              </p>
            </div>
          </div>
          <ItemForm
            mode="add"
            {...formData}
            prefill={{
              name: result.organic ? "Organic " : "",
              unit: "item",
              pluCode: result.code,
              pluOrganic: result.organic,
            }}
            addAnother={scanAnother}
            onAdded={onAdded}
          />
        </div>
      );

    case "unavailable":
      return (
        <div className="space-y-4 rounded-xl border p-4">
          <div className="flex items-start gap-3">
            <WifiOff className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <div className="text-sm">
              <p className="font-medium">We can&apos;t look up barcodes right now.</p>
              <p className="mt-0.5 text-muted-foreground">
                The product database didn&apos;t answer. Try again in a moment, or add the item
                by hand.
              </p>
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <Button
              size="lg"
              className="h-11 text-base"
              onClick={() => {
                setResult(null);
                setAttempt((n) => n + 1);
              }}
            >
              Try again
            </Button>
            <Button
              size="lg"
              variant="outline"
              className="h-11 text-base"
              nativeButton={false}
              render={<Link href="/add/manual" />}
            >
              Add manually
            </Button>
          </div>
        </div>
      );
  }
}

function ProductCard({ product }: { product: ProductInfo }) {
  // If the image can't be loaded (OFF's image server is slow or down), show
  // the placeholder icon instead of an empty box.
  const [imageFailed, setImageFailed] = useState(false);
  return (
    <div className="flex items-center gap-4 rounded-xl border bg-card p-3">
      <div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted">
        {product.imageUrl && !imageFailed ? (
          <Image
            src={product.imageUrl}
            alt=""
            width={64}
            height={64}
            // OFF's front_*.200 images are already small thumbnails. Loading
            // them straight from OFF skips our image optimizer, which timed
            // out waiting on OFF's image server.
            unoptimized
            onError={() => setImageFailed(true)}
            className="size-16 object-contain"
          />
        ) : (
          <PackageSearch className="size-6 text-muted-foreground" aria-hidden="true" />
        )}
      </div>
      <div className="min-w-0 text-sm">
        <p className="truncate text-base font-semibold">{product.name}</p>
        {(product.brand || product.packageQuantity) && (
          <p className="truncate text-muted-foreground">
            {[product.brand, product.packageQuantity].filter(Boolean).join(" · ")}
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          {product.source === "open_food_facts" ? "From Open Food Facts" : "Added by a FoodSense user"}
        </p>
      </div>
    </div>
  );
}

function PluCard({ plu }: { plu: PluInfo }) {
  return (
    <div className="flex items-center gap-4 rounded-xl border bg-card p-3">
      <div className="flex size-16 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
        <Apple className="size-7" aria-hidden="true" />
      </div>
      <div className="min-w-0 text-sm">
        <p className="truncate text-base font-semibold">{plu.name}</p>
        <p className="text-muted-foreground">
          Produce code {plu.organic ? `9${plu.code}` : plu.code}
          {plu.organic && " · Organic"}
        </p>
      </div>
    </div>
  );
}
