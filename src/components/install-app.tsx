"use client";

import { Download, Share, X } from "lucide-react";
import Image from "next/image";
import { useSyncExternalStore } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useLocalStorageFlag } from "@/hooks/use-local-storage-flag";
import {
  getInstallState,
  getServerInstallState,
  promptInstall,
  subscribeInstallState,
  type InstallState,
} from "@/lib/pwa-install";

// "Install FoodSense" UI. Android/Chrome: a button that opens the browser's
// install dialog. iPhone: "Add to Home Screen" steps. Nothing at all when the
// app is already installed, or when this browser can't install it.

const BANNER_DISMISSED_KEY = "foodsense:install-banner-dismissed";

export const IOS_INSTALL_STEPS = "Tap the Share button, then “Add to Home Screen”.";

export function useInstallState(): InstallState {
  return useSyncExternalStore(subscribeInstallState, getInstallState, getServerInstallState);
}

async function install() {
  const outcome = await promptInstall();
  if (outcome === "accepted") toast.success("FoodSense is being installed.");
}

/** For the household / settings sheet. */
export function InstallAppButton() {
  const state = useInstallState();

  if (state === "prompt") {
    return (
      <Button variant="outline" className="h-11 w-full" onClick={install}>
        <Download aria-hidden="true" />
        Install FoodSense
      </Button>
    );
  }

  if (state === "ios") {
    return (
      <p className="flex items-start gap-2 rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">
        <Share className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <span>
          <span className="font-medium text-foreground">Install FoodSense: </span>
          {IOS_INSTALL_STEPS}
        </span>
      </p>
    );
  }

  return null;
}

/** Dismissible banner on /inventory. Once dismissed, it never comes back on this device. */
export function InstallBanner() {
  const state = useInstallState();
  // Treated as dismissed until hydrated, so it never flashes.
  const [dismissed, dismiss] = useLocalStorageFlag(BANNER_DISMISSED_KEY, true);

  if (dismissed || (state !== "prompt" && state !== "ios")) return null;

  return (
    <div
      role="region"
      aria-label="Install FoodSense"
      className="flex items-center gap-2 rounded-lg border bg-primary/5 py-2 pl-3 text-sm"
    >
      <Image
        src="/icons/icon-192.png"
        alt=""
        width={36}
        height={36}
        unoptimized
        className="size-9 shrink-0 rounded-md border"
      />
      <div className="min-w-0 flex-1">
        <p className="font-medium">Install FoodSense</p>
        <p className="text-muted-foreground">
          {state === "prompt"
            ? "Add it to your home screen for quick access."
            : IOS_INSTALL_STEPS}
        </p>
      </div>
      {state === "prompt" && (
        <Button size="sm" className="h-9 px-3" onClick={install}>
          Install
        </Button>
      )}
      <button
        type="button"
        aria-label="Dismiss"
        onClick={dismiss}
        className="flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <X className="size-4" aria-hidden="true" />
      </button>
    </div>
  );
}
