"use client";

import { useEffect } from "react";
import { toast } from "sonner";

// Registers public/sw.js, in PRODUCTION BUILDS ONLY (`npm run build` +
// `npm start`, or Vercel). Under `npm run dev` it instead removes any service
// worker left over from testing a production build on localhost, so cached
// files never get in the way of development.
//
// Updates: the browser checks for a new sw.js on navigation, and we also
// check whenever the app comes back to the foreground. A new worker waits;
// we show "A new version is available" with a Reload button, which tells it
// to take over and then reloads the page once it has.

const UPDATE_TOAST_ID = "sw-update";

export function ServiceWorkerRegistrar() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;

    if (process.env.NODE_ENV !== "production") {
      navigator.serviceWorker
        .getRegistrations()
        .then((registrations) => Promise.all(registrations.map((r) => r.unregister())))
        .catch(() => undefined);
      return;
    }

    let reloading = false;
    let registration: ServiceWorkerRegistration | undefined;

    const showUpdateToast = (worker: ServiceWorker) => {
      toast("A new version is available", {
        id: UPDATE_TOAST_ID,
        duration: Infinity,
        action: {
          label: "Reload",
          onClick: () => {
            reloading = true;
            worker.postMessage({ type: "SKIP_WAITING" });
          },
        },
      });
    };

    // Only an update if a worker already controls the page (not the first install).
    const watchInstalling = (worker: ServiceWorker | null) => {
      worker?.addEventListener("statechange", () => {
        if (worker.state === "installed" && navigator.serviceWorker.controller) {
          showUpdateToast(worker);
        }
      });
    };

    const onControllerChange = () => {
      if (reloading) window.location.reload();
    };

    const onVisible = () => {
      if (document.visibilityState === "visible") {
        registration?.update().catch(() => undefined);
      }
    };

    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);
    document.addEventListener("visibilitychange", onVisible);

    navigator.serviceWorker
      .register("/sw.js", { scope: "/", updateViaCache: "none" })
      .then((reg) => {
        registration = reg;
        if (reg.waiting && navigator.serviceWorker.controller) showUpdateToast(reg.waiting);
        watchInstalling(reg.installing);
        reg.addEventListener("updatefound", () => watchInstalling(reg.installing));
      })
      .catch((error: unknown) => {
        console.error("[FoodSense] service worker registration failed", error);
      });

    return () => {
      navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  return null;
}
