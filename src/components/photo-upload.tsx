"use client";

import { useRouter } from "next/navigation";
import { Camera, ImageUp, Loader2 } from "lucide-react";
import { useRef, useState } from "react";

import { PhotoCamera } from "@/components/photo-camera";
import { Button } from "@/components/ui/button";
import { resizeImageToJpeg } from "@/lib/image-resize";

// The shared photo upload flow (receipts, fridge scans):
// photo → resize in the browser → `start()` (a server action that creates the
// row and a signed upload URL) → PUT the JPEG straight to Supabase Storage
// (with progress) → `finish(id)` (starts the background job) → `hrefFor(id)`.

type ActionResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export type PhotoUploadProps = {
  /** Creates the row and returns its id and a signed upload URL. */
  start: () => Promise<ActionResult<{ id: string; signedUrl: string }>>;
  /** Marks it uploaded and starts the background job. */
  finish: (id: string) => Promise<ActionResult>;
  /** Where to go once it's uploaded. */
  hrefFor: (id: string) => string;
  /** Under the in-page camera's live preview (computers). */
  cameraHint: string;
  /** Disables the buttons (e.g. no location chosen yet). */
  disabled?: boolean;
  /** Longest side of the uploaded JPEG; default RECEIPT_MAX_SIDE. */
  maxSide?: number;
};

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

export function PhotoUpload({
  start,
  finish,
  hrefFor,
  cameraHint,
  disabled = false,
  maxSide,
}: PhotoUploadProps) {
  const router = useRouter();
  const cameraInput = useRef<HTMLInputElement>(null);
  const libraryInput = useRef<HTMLInputElement>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [cameraOpen, setCameraOpen] = useState(false);
  const busy = phase.kind !== "idle" && phase.kind !== "error";
  const blocked = busy || disabled;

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
      jpeg = await resizeImageToJpeg(file, maxSide ? { maxSide } : {});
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
      const started = await start();
      if (!started.ok) {
        setPhase({ kind: "error", message: started.error });
        return;
      }
      setPhase({ kind: "uploading", percent: 0 });
      await uploadWithProgress(started.signedUrl, jpeg, (percent) =>
        setPhase({ kind: "uploading", percent }),
      );

      setPhase({ kind: "starting" });
      const finished = await finish(started.id);
      if (!finished.ok) {
        setPhase({ kind: "error", message: finished.error });
        return;
      }
      router.push(hrefFor(started.id));
    } catch (error) {
      console.error("photo upload failed", error);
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
        <PhotoCamera
          hint={cameraHint}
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
            disabled={blocked}
          >
            <Camera className="size-5" aria-hidden="true" />
            Take a photo
          </Button>
          <Button
            size="lg"
            variant="outline"
            className="h-14 gap-2 text-base"
            onClick={() => libraryInput.current?.click()}
            disabled={blocked}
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
