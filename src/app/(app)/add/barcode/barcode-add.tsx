"use client";

import dynamic from "next/dynamic";
import { Camera, Search } from "lucide-react";
import { useRef, useState } from "react";

import {
  BarcodeLookupFlow,
  type BarcodeFormData,
} from "@/components/barcode-lookup-flow";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { classifyCode } from "@/lib/barcode";

// Client-only and loaded on demand, so the scanner (and its barcode library)
// never ships with other pages.
const BarcodeScanner = dynamic(
  () => import("@/components/barcode-scanner").then((m) => m.BarcodeScanner),
  {
    ssr: false,
    loading: () => (
      <div className="aspect-[4/3] w-full animate-pulse rounded-xl bg-muted" aria-hidden="true" />
    ),
  },
);

/**
 * /add/barcode: get a code from the camera or the keyboard, then hand it to
 * BarcodeLookupFlow, which looks it up and shows the prefilled add form.
 */
export function BarcodeAdd({ formData }: { formData: BarcodeFormData }) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  // The code being looked up, plus a counter so looking up the same code
  // again starts a fresh lookup.
  // startedAt: when the code was scanned or submitted (dev timing: scan → saved).
  const [lookup, setLookup] = useState<{ code: string; n: number; startedAt: number } | null>(
    null,
  );
  const resultRef = useRef<HTMLDivElement>(null);

  // The single entry point for a code, from the camera or the typed input.
  const startLookup = (code: string) => {
    const classified = classifyCode(code);
    if (classified.kind === "invalid") {
      setError(classified.error);
      return;
    }
    // Produce codes keep their organic "9"; the server classifies again.
    const canonical =
      classified.kind === "plu"
        ? `${classified.organic ? "9" : ""}${classified.code}`
        : classified.barcode;
    const startedAt = performance.now();
    setError(null);
    setLookup((prev) => ({ code: canonical, n: (prev?.n ?? 0) + 1, startedAt }));
    // Bring the result (product + form) into view.
    requestAnimationFrame(() => resultRef.current?.scrollIntoView({ block: "start" }));
  };

  const reset = () => {
    setText("");
    setError(null);
    setLookup(null);
  };

  return (
    <div className="space-y-5">
      {lookup ? (
        <Button
          variant="outline"
          className="h-11 w-full gap-2 text-base"
          onClick={reset}
        >
          <Camera className="size-5" aria-hidden="true" />
          Scan another
        </Button>
      ) : (
        // Unmounted (camera stopped) as soon as a code is found.
        <BarcodeScanner onDetected={startLookup} />
      )}

      <form
        className="space-y-2"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          startLookup(text);
        }}
      >
        <Label htmlFor="barcode">Or type a barcode or produce code</Label>
        <p id="barcode-hint" className="text-sm text-muted-foreground">
          The numbers under the barcode, or the number on the fruit sticker (e.g. 4011).
        </p>
        <div className="flex gap-2">
          <Input
            id="barcode"
            name="barcode"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            enterKeyHint="search"
            placeholder="e.g. 3017620422003 or 4011"
            maxLength={32}
            className="h-11 text-base tracking-wide"
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "barcode-hint barcode-error" : "barcode-hint"}
          />
          <Button type="submit" size="lg" className="h-11 shrink-0 gap-1.5 px-4 text-base">
            <Search className="size-4" aria-hidden="true" />
            Look up
          </Button>
        </div>
        {error && (
          <p id="barcode-error" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </form>

      <div ref={resultRef} className="scroll-mt-16">
        {lookup && (
          <BarcodeLookupFlow
            key={`${lookup.code}-${lookup.n}`}
            barcode={lookup.code}
            onScanAnother={reset}
            formData={formData}
            startedAt={lookup.startedAt}
          />
        )}
      </div>
    </div>
  );
}
