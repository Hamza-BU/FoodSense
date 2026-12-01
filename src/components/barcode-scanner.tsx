"use client";

import { Camera, CameraOff, Flashlight, FlashlightOff, Loader2, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
// Types only: the polyfill itself is loaded on demand (see getDetector).
import type { BarcodeDetector as BarcodeDetectorType } from "barcode-detector/ponyfill";

import { Button } from "@/components/ui/button";
import { createScanConfirmer, normalizeScannedCode, SCAN_FORMATS } from "@/lib/barcode";

// Camera barcode scanner. Load it with next/dynamic (ssr: false): see
// src/app/(app)/add/barcode/barcode-add.tsx.
//
// Detection: the browser's native BarcodeDetector only when it supports ALL
// our formats (Chrome on Android, macOS). Windows Chrome/Edge either lack it
// or report no formats, so they use the `barcode-detector` polyfill (ZXing-C++
// as WebAssembly; also iPhone Safari). The .wasm is bundled and served by us,
// and loaded up front so a loading failure shows as an error, not silence.
//
// RULE: the camera must always be stopped when this component unmounts, the
// tab is hidden, or the page is left, so the camera light never stays on.
// stopCamera() is called from all of those paths.

type Detector = Pick<BarcodeDetectorType, "detect">;
type DetectorKind = "native" | "zxing-wasm";

type Status =
  | "starting"
  | "scanning"
  | "needs-tap" // autoplay was blocked: show a Start button
  | "paused" // tab was hidden
  | "denied"
  | "no-camera"
  | "unsupported"
  | "insecure"
  | "error";

const IS_DEV = process.env.NODE_ENV === "development";
/** Fallback pace when requestVideoFrameCallback isn't available. */
const SCAN_INTERVAL_MS = 150;
/** This many failed detect() calls in a row means scanning is broken. */
const MAX_CONSECUTIVE_ERRORS = 10;

let polyfillReady: Promise<void> | null = null;

async function getDetector(): Promise<{
  detector: Detector;
  kind: DetectorKind;
  nativeFormats: string;
}> {
  const formats = [...SCAN_FORMATS];
  const Native = (window as unknown as { BarcodeDetector?: typeof BarcodeDetectorType })
    .BarcodeDetector;
  let nativeFormats = "not available";
  if (Native) {
    try {
      const supported = await Native.getSupportedFormats();
      nativeFormats = supported.length ? supported.join(",") : "none";
      // Use the native one only if it supports every format we scan.
      if (formats.every((f) => supported.includes(f))) {
        return { detector: new Native({ formats }), kind: "native", nativeFormats };
      }
    } catch (error) {
      nativeFormats = "error";
      console.warn("[scanner] native BarcodeDetector unusable:", error);
    }
  }

  const { BarcodeDetector, prepareZXingModule } = await import("barcode-detector/ponyfill");
  polyfillReady ??= (async () => {
    // Serve the ZXing .wasm ourselves (bundled from node_modules) instead of
    // the default jsDelivr CDN: no third-party request, always the right version.
    const wasmUrl = new URL(
      "../../node_modules/zxing-wasm/dist/reader/zxing_reader.wasm",
      import.meta.url,
    ).href;
    // fireImmediately: load and compile the .wasm now, so a failure surfaces
    // here instead of as silently failing detect() calls later.
    await prepareZXingModule({
      overrides: {
        locateFile: (path: string, prefix: string) =>
          path.endsWith(".wasm") ? wasmUrl : prefix + path,
      },
      fireImmediately: true,
    });
  })().catch((error: unknown) => {
    polyfillReady = null; // allow a retry
    throw error;
  });
  await polyfillReady;
  return { detector: new BarcodeDetector({ formats }), kind: "zxing-wasm", nativeFormats };
}

export function BarcodeScanner({ onDetected }: { onDetected: (code: string) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const cancelLoopRef = useRef<(() => void) | null>(null);
  const runRef = useRef(0); // bumps on every start/stop, so stale loops exit
  const onDetectedRef = useRef(onDetected);
  const [status, setStatus] = useState<Status>("starting");
  const statusRef = useRef<Status>("starting");
  const [errorDetail, setErrorDetail] = useState<string | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  // Front-facing cameras (laptop webcams) are mirrored in the preview only,
  // so aiming feels natural. Decoding always uses the raw frames.
  const [mirrored, setMirrored] = useState(false);

  useEffect(() => {
    onDetectedRef.current = onDetected;
  }, [onDetected]);
  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  /** Stops every camera track and the scan loop. Safe to call any time. */
  const stopCamera = useCallback(() => {
    runRef.current++;
    cancelLoopRef.current?.();
    cancelLoopRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setTorchOn(false);
    setTorchSupported(false);
  }, []);

  const startCamera = useCallback(async () => {
    stopCamera();
    const run = runRef.current;
    setStatus("starting");
    setErrorDetail(null);

    if (!window.isSecureContext) return setStatus("insecure");
    if (!navigator.mediaDevices?.getUserMedia) return setStatus("unsupported");

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: "environment" },
          // 1D barcodes need detail: ask for 1080p, accept what the camera has.
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
      });
    } catch (error) {
      if (run !== runRef.current) return;
      const name = error instanceof DOMException ? error.name : "";
      console.warn("[scanner] getUserMedia failed:", error);
      setStatus(
        name === "NotAllowedError" || name === "SecurityError"
          ? "denied"
          : name === "NotFoundError" || name === "OverconstrainedError"
            ? "no-camera"
            : "error",
      );
      if (name === "NotReadableError") setErrorDetail("It may be in use by another app.");
      return;
    }

    // Stopped or unmounted while the permission prompt was open.
    if (run !== runRef.current) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    streamRef.current = stream;

    const track = stream.getVideoTracks()[0];
    const capabilities = track?.getCapabilities?.() as
      | (MediaTrackCapabilities & { torch?: boolean; focusMode?: string[] })
      | undefined;
    setTorchSupported(Boolean(capabilities?.torch));
    // Continuous autofocus where the camera offers it (most phones).
    if (capabilities?.focusMode?.includes("continuous")) {
      track
        .applyConstraints({ advanced: [{ focusMode: "continuous" } as MediaTrackConstraintSet] })
        .catch(() => {});
    }
    // No facingMode reported (typical for laptop webcams) or "user" → mirror.
    const facing = track?.getSettings().facingMode;
    setMirrored(facing !== "environment");

    const video = videoRef.current;
    if (!video) return stopCamera();
    video.srcObject = stream;
    try {
      await video.play();
    } catch {
      // Autoplay blocked (e.g. iOS Low Power Mode): needs a tap.
      if (run === runRef.current) {
        stopCamera();
        setStatus("needs-tap");
      }
      return;
    }

    let detector: Detector;
    let kind: DetectorKind;
    let nativeFormats: string;
    try {
      ({ detector, kind, nativeFormats } = await getDetector());
    } catch (error) {
      console.error("[scanner] couldn't load the barcode reader:", error);
      if (run === runRef.current) {
        stopCamera();
        setStatus("error");
        setErrorDetail("The barcode reader couldn't load. Check your connection and try again.");
      }
      return;
    }
    if (run !== runRef.current) return;
    setStatus("scanning");

    if (IS_DEV) {
      console.info(
        `[scanner] detector: ${kind} (native formats: ${nativeFormats}), video: ${video.videoWidth}×${video.videoHeight}`,
      );
    }

    const confirmer = createScanConfirmer(2);
    let consecutiveErrors = 0;
    let busy = false;

    const scanFrame = async () => {
      if (run !== runRef.current || busy) return;
      if (video.readyState < 2 || video.videoWidth === 0) return;
      busy = true;
      try {
        const results = await detector.detect(video);
        if (run !== runRef.current) return;
        consecutiveErrors = 0;

        const read = results.find((r) => (SCAN_FORMATS as readonly string[]).includes(r.format));
        const code = read ? normalizeScannedCode(read.rawValue, read.format) : null;

        const confirmed = confirmer.push(code);
        if (confirmed) {
          navigator.vibrate?.(60);
          stopCamera();
          onDetectedRef.current(confirmed);
          return;
        }
      } catch (error) {
        // Logged, never silently ignored. Many in a row = scanning is broken.
        consecutiveErrors++;
        console.warn("[scanner] detect() failed:", error);
        if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS && run === runRef.current) {
          stopCamera();
          setStatus("error");
          setErrorDetail("Scanning stopped working. Try again, or type the code below.");
          return;
        }
      } finally {
        busy = false;
      }
    };

    // Scan once per new video frame where supported, otherwise every 150 ms.
    // Never overlapping: a slow decode simply skips frames.
    if ("requestVideoFrameCallback" in HTMLVideoElement.prototype) {
      let handle = 0;
      const onFrame = () => {
        if (run !== runRef.current) return;
        void scanFrame().finally(() => {
          if (run === runRef.current) handle = video.requestVideoFrameCallback(onFrame);
        });
      };
      handle = video.requestVideoFrameCallback(onFrame);
      cancelLoopRef.current = () => video.cancelVideoFrameCallback(handle);
    } else {
      let timer = 0;
      const tick = () => {
        if (run !== runRef.current) return;
        void scanFrame().finally(() => {
          if (run === runRef.current) timer = window.setTimeout(tick, SCAN_INTERVAL_MS);
        });
      };
      timer = window.setTimeout(tick, SCAN_INTERVAL_MS);
      cancelLoopRef.current = () => window.clearTimeout(timer);
    }
  }, [stopCamera]);

  // Start on mount; ALWAYS stop on unmount.
  useEffect(() => {
    // Deferred a tick so React's dev double-mount doesn't open the camera twice.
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
        if (current === "scanning" || current === "starting") {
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

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  };

  const showVideo = status === "starting" || status === "scanning";

  return (
    <div className="space-y-2">
      <div className="relative aspect-[4/3] w-full overflow-hidden rounded-xl bg-black">
        <video
          ref={videoRef}
          className={
            showVideo ? `h-full w-full object-cover ${mirrored ? "-scale-x-100" : ""}` : "hidden"
          }
          muted
          playsInline
          autoPlay
          aria-label="Camera preview"
        />

        {showVideo && (
          <>
            {/* Scan frame: a wide box like a barcode, dimming the rest. */}
            <div
              className="pointer-events-none absolute top-1/2 left-1/2 h-[38%] w-[78%] -translate-x-1/2 -translate-y-1/2 rounded-lg border-2 border-white/90 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]"
              aria-hidden="true"
            />
            <p className="absolute inset-x-0 bottom-3 text-center text-sm font-medium text-white drop-shadow">
              {status === "starting" ? (
                <span className="inline-flex items-center gap-1.5">
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Starting camera…
                </span>
              ) : (
                "Point at the barcode"
              )}
            </p>
            {torchSupported && (
              <button
                type="button"
                onClick={toggleTorch}
                aria-pressed={torchOn}
                aria-label={torchOn ? "Turn off flashlight" : "Turn on flashlight"}
                className="absolute top-3 right-3 flex size-10 items-center justify-center rounded-full bg-black/50 text-white"
              >
                {torchOn ? (
                  <FlashlightOff className="size-5" aria-hidden="true" />
                ) : (
                  <Flashlight className="size-5" aria-hidden="true" />
                )}
              </button>
            )}
          </>
        )}

        {!showVideo && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-5 text-center text-sm text-white">
            <StatusMessage
              status={status}
              detail={errorDetail}
              onRetry={() => void startCamera()}
            />
          </div>
        )}
      </div>
    </div>
  );
}

function StatusMessage({
  status,
  detail,
  onRetry,
}: {
  status: Status;
  detail: string | null;
  onRetry: () => void;
}) {
  const retry = (label: string, icon = <RotateCcw className="size-4" aria-hidden="true" />) => (
    <Button variant="secondary" className="h-10 gap-1.5 px-4" onClick={onRetry}>
      {icon}
      {label}
    </Button>
  );

  switch (status) {
    case "needs-tap":
      return (
        <>
          <Camera className="size-8" aria-hidden="true" />
          <p>Tap to start the camera.</p>
          {retry("Start camera", <Camera className="size-4" aria-hidden="true" />)}
        </>
      );
    case "paused":
      return (
        <>
          <Camera className="size-8" aria-hidden="true" />
          <p>Camera paused.</p>
          {retry("Resume", <Camera className="size-4" aria-hidden="true" />)}
        </>
      );
    case "denied":
      return (
        <>
          <CameraOff className="size-8" aria-hidden="true" />
          <p className="font-medium">Camera access is blocked.</p>
          <p className="text-white/80">
            Allow the camera for this site: tap the icon next to the address bar (or your
            browser&apos;s site settings), set Camera to Allow, then try again.
          </p>
          {retry("Try again")}
        </>
      );
    case "no-camera":
      return (
        <>
          <CameraOff className="size-8" aria-hidden="true" />
          <p className="font-medium">No camera found.</p>
          <p className="text-white/80">Type the code below instead.</p>
        </>
      );
    case "unsupported":
      return (
        <>
          <CameraOff className="size-8" aria-hidden="true" />
          <p className="font-medium">This browser can&apos;t scan barcodes.</p>
          <p className="text-white/80">Type the code below instead.</p>
        </>
      );
    case "insecure":
      return (
        <>
          <CameraOff className="size-8" aria-hidden="true" />
          <p className="font-medium">
            The camera only works on a secure (https) connection or on localhost.
          </p>
        </>
      );
    default:
      return (
        <>
          <CameraOff className="size-8" aria-hidden="true" />
          <p className="font-medium">Couldn&apos;t scan.</p>
          <p className="text-white/80">{detail ?? "The camera couldn't start."}</p>
          {retry("Try again")}
        </>
      );
  }
}
