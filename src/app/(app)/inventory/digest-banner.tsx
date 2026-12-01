"use client";

import { BellRing, ChevronRight, X } from "lucide-react";

import { useLocalStorageFlag } from "@/hooks/use-local-storage-flag";
import { useToday } from "@/hooks/use-today";
import { digestBannerText } from "@/lib/digest";
import type { CalendarDate } from "@/lib/expiry";

// "3 items expire soon. Use them first!" at the top of /inventory, shown when
// the daily expiry check made a digest for the device's today. Dismissing it
// is remembered on this device (localStorage, per digest).

export type BannerDigest = { id: string; localDate: CalendarDate; itemCount: number };

const STORAGE_PREFIX = "foodsense:digest-dismissed:";

export function DigestBanner({
  digest,
  onShow,
}: {
  digest: BannerDigest;
  /** Switches to the Expiring soon view; omitted when it's already showing. */
  onShow?: () => void;
}) {
  const today = useToday();
  // Hidden on the server and during hydration: no flash before the check.
  const [dismissed, dismiss] = useLocalStorageFlag(STORAGE_PREFIX + digest.id, true);

  if (dismissed || today !== digest.localDate) return null;

  const text = digestBannerText(digest.itemCount);

  return (
    <div
      role="status"
      className="flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200"
    >
      {onShow ? (
        <button
          type="button"
          onClick={onShow}
          className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg py-2 pl-3 text-left text-sm font-medium focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <BellRing className="size-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1">{text}</span>
          <ChevronRight className="size-4 shrink-0" aria-hidden="true" />
        </button>
      ) : (
        <p className="flex min-h-11 min-w-0 flex-1 items-center gap-2 py-2 pl-3 text-sm font-medium">
          <BellRing className="size-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1">{text}</span>
        </p>
      )}
      <button
        type="button"
        aria-label="Dismiss"
        onClick={dismiss}
        className="flex size-11 shrink-0 items-center justify-center rounded-lg focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <X className="size-4" aria-hidden="true" />
      </button>
    </div>
  );
}
