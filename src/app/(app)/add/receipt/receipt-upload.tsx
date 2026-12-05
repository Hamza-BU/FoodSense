"use client";

import { PhotoUpload } from "@/components/photo-upload";
import { finishReceiptUpload, startReceiptUpload } from "@/lib/receipt-actions";

// Receipt photo → shared upload flow (src/components/photo-upload.tsx) →
// /add/receipt/[id].

export function ReceiptUpload({ householdId }: { householdId: string }) {
  return (
    <PhotoUpload
      start={async () => {
        const started = await startReceiptUpload({ householdId });
        return started.ok
          ? { ok: true, id: started.receiptId, signedUrl: started.signedUrl }
          : started;
      }}
      finish={(receiptId) => finishReceiptUpload({ receiptId })}
      hrefFor={(receiptId) => `/add/receipt/${receiptId}`}
      cameraHint="Hold the receipt flat and fill the frame, with all the lines in view."
    />
  );
}
