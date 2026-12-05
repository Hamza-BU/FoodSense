"use client";

import { Lightbulb, ShieldCheck } from "lucide-react";
import { useState } from "react";

import { LocationPicker } from "@/components/item-form";
import { PhotoUpload } from "@/components/photo-upload";
import { Label } from "@/components/ui/label";
import type { StorageLocation } from "@/db/schema";
import { FRIDGE_PHOTO_MAX_SIDE } from "@/lib/fridge-scan";
import { finishFridgeScan, startFridgeScan } from "@/lib/fridge-scan-actions";

// Where the photo is from (chosen first: matching only looks at that place),
// then the shared photo upload flow → /add/fridge/[id].

export function FridgeUpload({ householdId }: { householdId: string }) {
  const [location, setLocation] = useState<StorageLocation>("fridge");

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <Label id="scan-location-label">Where is this photo from?</Label>
        <LocationPicker labelledBy="scan-location-label" value={location} onChange={setLocation} />
      </div>

      <PhotoUpload
        start={async () => {
          const started = await startFridgeScan({ householdId, location });
          return started.ok ? { ok: true, id: started.scanId, signedUrl: started.signedUrl } : started;
        }}
        finish={(scanId) => finishFridgeScan({ scanId })}
        hrefFor={(scanId) => `/add/fridge/${scanId}`}
        cameraHint="One shelf at a time, with the door fully open and the light on."
        maxSide={FRIDGE_PHOTO_MAX_SIDE}
      />

      <div className="space-y-2 rounded-xl border bg-muted/40 p-4 text-sm">
        <p className="flex gap-2">
          <Lightbulb className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
          <span>One shelf at a time works best. Open the door fully and turn the light on.</span>
        </p>
        <p className="flex gap-2 text-muted-foreground">
          <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>
            We delete the photo after you review it (or after a day if you don&apos;t). Only the
            food names are kept.
          </span>
        </p>
      </div>
    </div>
  );
}
