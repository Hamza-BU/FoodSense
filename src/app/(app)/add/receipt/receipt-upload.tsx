"use client";

import { useRouter } from "next/navigation";
import { Camera, ImageUp, Loader2 } from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { resizeImageToJpeg } from "@/lib/image-resize";
import { finishReceiptUpload, startReceiptUpload } from "@/lib/receipt-actions";

import { ReceiptCamera } from "./receipt-camera";

// Photo → resize in the browser → signed upload URL (server action) → PUT the
// JPEG straight to Supabase Storage (with progress) → finishReceiptUpload
// (starts the background job) → /add/receipt/[id].

type Phase =
  | { kind: "idle" }
  | { kind: "preparing" }
  | { kind: "uploading"; percent: number }
  | { kind: "starting" }
  | { kind: "error"; message: string };

/** PUTs the file to a Supabase signed upload URL, reporting progress (0–100). */
function uploadWithProgress(
  signedUrl: string,
  file: Blob,
  onProgress: (percent: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", signedUrl);
    xhr.setRequestHeader("content-type", "image/jpeg");
    xhr.setRequestHeader("x-upsert", "false");
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable)
        onProgress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300
        ? resolve()
        : reject(new Error(`Upload failed (${xhr.status})`));
    xhr.onerror = () => reject(new Error("Upload failed (network)"));
    xhr.send(file);
  });
}

export function ReceiptUpload({ householdId }: { householdId: string }) {
  const router = useRouter();
  const cameraInput = useRef<HTMLInputElement>(null);
  const libraryInput = useRef<HTMLInputElement>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [cameraOpen, setCameraOpen] = useState(false);
  const busy = phase.kind !== "idle" && phase.kind !== "error";

  // Phones/tablets (touch as the main pointer) open their own camera app via
  // <input capture>. Computers ignore `capture` and show a file picker, so
  // they get the in-page camera instead.
  function takePhoto() {
    if (window.matchMedia("(pointer: coarse)").matches)
      cameraInput.current?.click();
    else setCameraOpen(true);
  }

  async function handleFile(file: Blob | undefined) {
    if (!file) return;
    setCameraOpen(false);
    if (!file.type.startsWith("image/") && file.type !== "") {
      setPhase({
        kind: "error",
        message: "That isn't a photo. Please choose an image.",
      });
      return;
    }

    setPhase({ kind: "preparing" });
    let jpeg: Blob;
    try {
      jpeg = await resizeImageToJpeg(file);
    } catch (error) {
      console.error("resize failed", error);
      setPhase({
        kind: "error",
        message:
          "We couldn't open that photo. Try another one, or take a new photo.",
      });
      return;
    }

    try {
      const started = await startReceiptUpload({ householdId });
      if (!started.ok) {
        setPhase({ kind: "error", message: started.error });
        return;
      }
      setPhase({ kind: "uploading", percent: 0 });
      await uploadWithProgress(started.signedUrl, jpeg, (percent) =>
        setPhase({ kind: "uploading", percent }),
      );

      setPhase({ kind: "starting" });
      const finished = await finishReceiptUpload({
        receiptId: started.receiptId,
      });
      if (!finished.ok) {
        setPhase({ kind: "error", message: finished.error });
        return;
      }
      router.push(`/add/receipt/${started.receiptId}`);
    } catch (error) {
      console.error("receipt upload failed", error);
      setPhase({
        kind: "error",
        message: "The upload didn't work. Check your connection and try again.",
      });
    }
  }

  return (
    <div className="space-y-4">
      {/* Hidden inputs; the buttons open them. capture="environment" opens the back camera on phones. */}
      <input
        ref={cameraInput}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          void handleFile(e.target.files?.[0]);
          e.target.value = ""; // allow picking the same file again
        }}
      />
      <input
        ref={libraryInput}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          void handleFile(e.target.files?.[0]);
          e.target.value = "";
        }}
      />

      {cameraOpen ? (
        <ReceiptCamera
          onCapture={(photo) => void handleFile(photo)}
          onCancel={() => setCameraOpen(false)}
          onChooseFile={() => {
            setCameraOpen(false);
            libraryInput.current?.click();
          }}
        />
      ) : (
        <div className="grid gap-3">
          <Button
            size="lg"
            className="h-14 gap-2 text-base"
            onClick={takePhoto}
            disabled={busy}
          >
            <Camera className="size-5" aria-hidden="true" />
            Take a photo
          </Button>
          <Button
            size="lg"
            variant="outline"
            className="h-14 gap-2 text-base"
            onClick={() => libraryInput.current?.click()}
            disabled={busy}
          >
            <ImageUp className="size-5" aria-hidden="true" />
            Choose from photos
          </Button>
        </div>
      )}

      <div aria-live="polite">
        {busy && <Progress phase={phase} />}
        {phase.kind === "error" && (
          <p className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
            {phase.message}
          </p>
        )}
      </div>
    </div>
  );
}

function Progress({ phase }: { phase: Phase }) {
  const percent = phase.kind === "uploading" ? phase.percent : null;
  const label =
    phase.kind === "preparing"
      ? "Preparing the photo…"
      : phase.kind === "uploading"
        ? `Uploading… ${phase.percent}%`
        : "Starting to read it…";
  return (
    <div className="space-y-2 rounded-lg border p-3">
      <p className="flex items-center gap-2 text-sm font-medium">
        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
        {label}
      </p>
      <div
        className="h-2 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent ?? undefined}
        aria-label="Upload progress"
      >
        <div
          className="h-full rounded-full bg-primary transition-[width]"
          style={{
            width: `${phase.kind === "starting" ? 100 : (percent ?? 5)}%`,
          }}
        />
      </div>
    </div>
  );
}
