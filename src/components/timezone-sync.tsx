"use client";

import { useEffect } from "react";

import { saveTimezone } from "@/lib/profile-actions";

// Keeps profiles.timezone in step with the device, so the daily expiry digest
// uses the user's local "today" and notify hour. Rendered by the app header
// (every app page, including right after login); only calls the server when
// the device's timezone differs from the saved one. Renders nothing.
export function TimezoneSync({ savedTimeZone }: { savedTimeZone: string }) {
  useEffect(() => {
    const deviceTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!deviceTimeZone || deviceTimeZone === savedTimeZone) return;
    saveTimezone(deviceTimeZone).catch((error: unknown) => {
      console.error("[FoodSense] couldn't save timezone", error);
    });
  }, [savedTimeZone]);

  return null;
}
