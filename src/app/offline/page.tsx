import type { Metadata } from "next";
import { WifiOff } from "lucide-react";

import { CenteredShell } from "@/components/centered-shell";

export const metadata: Metadata = { title: "Offline · FoodSense" };

// Shown by the service worker (public/sw.js) when a page can't load because
// the device is offline. It's pre-cached when the service worker installs, so
// it must stay fully static: no session, no personal data.
export default function OfflinePage() {
  return (
    <CenteredShell>
      <div className="space-y-4 text-center">
        <WifiOff className="mx-auto size-10 text-muted-foreground" aria-hidden="true" />
        <h1 className="text-xl font-semibold">No connection</h1>
        <p className="text-muted-foreground">
          You&apos;re offline. FoodSense needs a connection to sync your food.
        </p>
        {/* A full page load, so the service worker tries the network again. */}
        <a
          href="/inventory"
          className="inline-flex h-11 items-center justify-center rounded-lg bg-primary px-5 text-sm font-medium text-primary-foreground hover:bg-primary/90"
        >
          Try again
        </a>
      </div>
    </CenteredShell>
  );
}
