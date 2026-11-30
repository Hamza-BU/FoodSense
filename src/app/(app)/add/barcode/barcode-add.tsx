"use client";

import { Camera, Search } from "lucide-react";
import { useState } from "react";

import {
  BarcodeLookupFlow,
  type BarcodeFormData,
} from "@/components/barcode-lookup-flow";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { classifyCode } from "@/lib/barcode";

/**
 * /add/barcode: get a barcode (typed for now; the camera comes next), then
 * hand it to BarcodeLookupFlow, which looks it up and shows the add form.
 */
export function BarcodeAdd({ formData }: { formData: BarcodeFormData }) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  // The barcode being looked up, plus a counter so looking up the same code
  // again starts a fresh lookup.
  const [lookup, setLookup] = useState<{ code: string; n: number } | null>(null);

  // The single entry point for a barcode: the typed input calls it now, and
  // the camera scanner will call it too.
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
    setError(null);
    setLookup((prev) => ({ code: canonical, n: (prev?.n ?? 0) + 1 }));
  };

  const reset = () => {
    setText("");
    setError(null);
    setLookup(null);
  };

  return (
    <div className="space-y-5">
      {/* ── CAMERA SCANNER GOES HERE (next step) ─────────────────────────
          Render the camera scanner in this slot and call
          startLookup(scannedCode) when it reads a barcode. */}
      <div className="flex items-center gap-3 rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
        <Camera className="size-5 shrink-0" aria-hidden="true" />
        Camera scanning is coming soon. For now, type the code below.
      </div>

      <form
        className="space-y-2"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          startLookup(text);
        }}
      >
        <Label htmlFor="barcode">Barcode or produce code</Label>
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

      {lookup && (
        <BarcodeLookupFlow
          key={`${lookup.code}-${lookup.n}`}
          barcode={lookup.code}
          onScanAnother={reset}
          formData={formData}
        />
      )}
    </div>
  );
}
