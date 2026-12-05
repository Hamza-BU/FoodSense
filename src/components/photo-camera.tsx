"use client";

import { Camera, ImageUp, Loader2, RotateCcw, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";

// In-page camera for taking a photo (receipts, fridge shelves) on computers
// (laptop/USB webcams), where <input capture> just opens a file picker.
// Phones use their own camera app instead (see photo-upload.tsx).
//
// RULE: the camera must always be stopped when this component unmounts, the
// tab is hidden, the page is left, or a photo is taken, so the camera light
// never stays on. stopCamera() is called from all of those paths.

type Status =
  | "starting"
  | "live"
  | "captured"
  | "paused"
  | "needs-tap"
  | "denied"
  | "no-camera"
  | "unsupported"
  | "insecure"
  | "error";

const CAPTURE_QUALITY = 0.92; // resized and re-compressed again before upload

export function PhotoCamera({
  hint,
  onCapture,
  onCancel,
  onChooseFile,
}: {
  /** Shown under the live preview, e.g. how to frame the photo. */
  hint: string;
  onCapture: (photo: Blob) => void;
  onCancel: () => void;
  onChooseFile: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const runRef = useRef(0);
  const [status, setStatus] = useState<Status>("starting");
  const statusRef = useRef(status);
  const [photo, setPhoto] = useState<{ blob: Blob; url: string } | null>(null);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  // Free the preview's object URL when it's replaced or on unmount.
  useEffect(() => {
    return () => {
      if (photo) URL.revokeObjectURL(photo.url);
    };
  }, [photo]);

  /** Stops every camera track. Safe to call any time. */
  const stopCamera = useCallback(() => {
    runRef.current++;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);

  const startCamera = useCallback(async () => {
    stopCamera();
    const run = runRef.current;
    setStatus("starting");

    if (!window.isSecureContext) return setStatus("insecure");
    if (!navigator.mediaDevices?.getUserMedia) return setStatus("unsupported");

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        // Text and labels need detail: ask for 1080p, accept what the camera has.
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
      });
    } catch (error) {
      if (run !== runRef.current) return;
      const name = error instanceof DOMException ? error.name : "";
      console.warn("[photo-camera] getUserMedia failed:", error);
      setStatus(
        name === "NotAllowedError" || name === "SecurityError"
          ? "denied"
          : name === "NotFoundError" || name === "OverconstrainedError"
            ? "no-camera"
            : "error",
      );
      return;
    }
    // Stopped (unmounted, hidden, cancelled) while waiting for permission.
    if (run !== runRef.current) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    streamRef.current = stream;

    const video = videoRef.current;
    if (!video) return stopCamera();
    video.srcObject = stream;
    try {
      await video.play();
    } catch {
      if (run === runRef.current) {
        stopCamera();
        setStatus("needs-tap");
      }
      return;
    }
    if (run === runRef.current) setStatus("live");
  }, [stopCamera]);

  // Start on mount (deferred a tick so React's dev double-mount doesn't open
  // the camera twice); ALWAYS stop on unmount.
  useEffect(() => {
    const timer = window.setTimeout(() => void startCamera(), 0);
    return () => {
      window.clearTimeout(timer);
      stopCamera();
    };
  }, [startCamera, stopCamera]);

  // Stop when the tab is hidden or the page is left; resume when visible again.
  useEffect(() => {
    const onVisibility = () => {
      const current = statusRef.current;
      if (document.visibilityState === "hidden") {
        if (current === "live" || current === "starting") {
          stopCamera();
          setStatus("paused");
        }
      } else if (current === "paused") {
        void startCamera();
      }
    };
    const onPageHide = () => stopCamera();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, [startCamera, stopCamera]);

  function takePhoto() {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext("2d");
    if (!context) return setStatus("error");
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) return setStatus("error");
        stopCamera();
        setPhoto({ blob, url: URL.createObjectURL(blob) });
        setStatus("captured");
      },
      "image/jpeg",
      CAPTURE_QUALITY,
    );
  }

  function retake() {
    setPhoto(null);
    void startCamera();
  }

  function cancel() {
    stopCamera();
    onCancel();
  }

  const problem = problemMessage(status);

  return (
    <div className="space-y-3">
      <div className="relative aspect-[4/3] w-full overflow-hidden rounded-lg bg-black">
        {/* Not mirrored: text in the photo should read the right way round. */}
        <video
          ref={videoRef}
          className={`size-full object-contain ${status === "live" ? "" : "invisible"}`}
          playsInline
          muted
        />
        {photo && status === "captured" && (
          // eslint-disable-next-line @next/next/no-img-element -- local object URL preview
          <img
            src={photo.url}
            alt="The photo you took"
            className="absolute inset-0 size-full object-contain"
          />
        )}
        {status === "starting" && (
          <p className="absolute inset-0 flex items-center justify-center gap-2 text-sm text-white">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            Starting the camera…
          </p>
        )}
        {problem && (
          <p className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-white">
            {problem}
          </p>
        )}
      </div>

      {status === "live" && (
        <p className="text-center text-sm text-muted-foreground">
          {hint}
        </p>
      )}

      <div className="grid gap-3">
        {status === "live" && (
          <Button
            size="lg"
            className="h-14 gap-2 text-base"
            onClick={takePhoto}
          >
            <Camera className="size-5" aria-hidden="true" />
            Take photo
          </Button>
        )}
        {status === "captured" && photo && (
          <>
            <Button
              size="lg"
              className="h-14 text-base"
              onClick={() => onCapture(photo.blob)}
            >
              Use this photo
            </Button>
            <Button
              size="lg"
              variant="outline"
              className="h-14 gap-2 text-base"
              onClick={retake}
            >
              <RotateCcw className="size-5" aria-hidden="true" />
              Retake
            </Button>
          </>
        )}
        {(status === "paused" ||
          status === "needs-tap" ||
          status === "error" ||
          status === "denied") && (
          <Button
            size="lg"
            className="h-14 text-base"
            onClick={() => void startCamera()}
          >
            {status === "paused" || status === "needs-tap"
              ? "Start camera"
              : "Try again"}
          </Button>
        )}
        {problem && (
          <Button
            size="lg"
            variant="outline"
            className="h-14 gap-2 text-base"
            onClick={onChooseFile}
          >
            <ImageUp className="size-5" aria-hidden="true" />
            Choose a photo instead
          </Button>
        )}
        <Button variant="ghost" className="gap-2" onClick={cancel}>
          <X className="size-4" aria-hidden="true" />
          Cancel
        </Button>
      </div>
    </div>
  );
}

function problemMessage(status: Status): string | null {
  switch (status) {
    case "paused":
      return "Camera paused.";
    case "needs-tap":
      return "Tap Start camera to begin.";
    case "denied":
      return "FoodSense isn't allowed to use the camera. Allow it in your browser's site settings (the icon next to the address), then try again.";
    case "no-camera":
      return "No camera found on this device.";
    case "unsupported":
      return "This browser can't open the camera.";
    case "insecure":
      return "The camera only works over HTTPS (or on localhost).";
    case "error":
      return "The camera didn't start. It may be in use by another app.";
    default:
      return null;
  }
}
