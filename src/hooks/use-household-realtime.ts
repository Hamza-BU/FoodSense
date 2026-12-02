"use client";

import type { RealtimeChannel } from "@supabase/supabase-js";
import { useEffect, useEffectEvent } from "react";

import { parseItemBroadcast, type ItemBroadcast } from "@/lib/inventory-live";
import { createClient } from "@/lib/supabase/client";

/** Several triggers at once (reconnect + tab visible) only refetch once. */
const RESYNC_GAP_MS = 2000;

/**
 * Subscribes to the household's private realtime channel, `household:<id>`,
 * which the database trigger on inventory_items broadcasts to (see
 * drizzle/0011_household_realtime.sql). Supabase only lets the user join if
 * the RLS policy on realtime.messages says they're a member, checked with
 * their own session (JWT).
 *
 * - `onChange` gets every valid inventory_items change (including our own:
 *   the caller dedupes by version).
 * - `onResync` is called when something may have been missed: after the
 *   channel reconnects, and when the tab becomes visible again. The caller
 *   refetches (router.refresh()).
 *
 * Unsubscribes on unmount and when the household changes.
 */
export function useHouseholdRealtime(
  householdId: string,
  {
    onChange,
    onResync,
  }: {
    onChange: (change: ItemBroadcast) => void;
    onResync: () => void;
  },
) {
  const handleChange = useEffectEvent(onChange);
  const handleResync = useEffectEvent(onResync);

  useEffect(() => {
    const supabase = createClient();
    let channel: RealtimeChannel | null = null;
    let cancelled = false;
    let subscribedBefore = false;
    let lastResync = 0;

    const resync = () => {
      const now = Date.now();
      if (now - lastResync < RESYNC_GAP_MS) return;
      lastResync = now;
      handleResync();
    };

    void (async () => {
      // Realtime Authorization: send the user's current access token, so the
      // channel join is checked against the realtime.messages policy as them.
      // (supabase-js keeps it updated when the session refreshes.)
      await supabase.realtime.setAuth();
      if (cancelled) return;

      channel = supabase
        .channel(`household:${householdId}`, { config: { private: true } })
        .on("broadcast", { event: "*" }, (message: { payload?: unknown }) => {
          const change = parseItemBroadcast(message.payload);
          if (change) handleChange(change);
          else if (process.env.NODE_ENV === "development") {
            console.warn("[FoodSense] ignored realtime message", message);
          }
        })
        .subscribe((status, error) => {
          if (status === "SUBSCRIBED") {
            // A second SUBSCRIBED means we rejoined after losing the
            // connection: changes in between were missed.
            if (subscribedBefore) resync();
            subscribedBefore = true;
          } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
            // supabase-js retries by itself; a rejoin triggers a resync.
            console.warn(`[FoodSense] realtime ${status}`, error ?? "");
          }
        });
    })().catch((error: unknown) => {
      console.error("[FoodSense] realtime subscribe failed", error);
    });

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") resync();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [householdId]);
}
