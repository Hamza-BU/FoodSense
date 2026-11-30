"use client";

import { useSyncExternalStore } from "react";

import { today, type CalendarDate } from "@/lib/expiry";

// The device's local date ("YYYY-MM-DD"), or null during server rendering and
// hydration. The server only knows its own (UTC) date, which can be a day off
// from the user's, so anything that depends on "today" renders after hydration.
// Re-checks every minute and when the tab becomes visible, so a page left open
// overnight rolls over to the new day.

function subscribe(onChange: () => void) {
  const interval = window.setInterval(onChange, 60_000);
  document.addEventListener("visibilitychange", onChange);
  return () => {
    window.clearInterval(interval);
    document.removeEventListener("visibilitychange", onChange);
  };
}

const getServerSnapshot = () => null;

export function useToday(): CalendarDate | null {
  return useSyncExternalStore(subscribe, () => today(), getServerSnapshot);
}
