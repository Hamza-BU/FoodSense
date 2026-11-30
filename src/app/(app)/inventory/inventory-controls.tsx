"use client";

import { Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { STORAGE_LOCATIONS } from "@/components/storage-locations";
import {
  INVENTORY_VIEWS,
  MAX_SEARCH_LENGTH,
  type InventoryParams,
  type StorageLocation,
} from "@/lib/inventory-view";
import { cn } from "@/lib/utils";

const SEARCH_DEBOUNCE_MS = 250;

export type Navigate = (next: InventoryParams, mode: "push" | "replace") => void;

/**
 * Search, view switcher and location chips. They don't hold the view state
 * themselves: every change becomes a URL change (via `navigate`), and the
 * server renders the matching list.
 */
export function InventoryControls({
  params,
  counts,
  navigate,
}: {
  params: InventoryParams;
  counts: Record<StorageLocation, number>;
  navigate: Navigate;
}) {
  const [text, setText] = useState(params.q);
  const lastSent = useRef(params.q);

  // When the URL's search changes from outside (back button, a shared link,
  // "Clear search"), show it in the box, unless it's what the user just typed.
  const [syncedQ, setSyncedQ] = useState(params.q);
  if (params.q !== syncedQ) {
    setSyncedQ(params.q);
    if (params.q !== text.trim()) setText(params.q);
  }

  // Debounced: update the URL once typing pauses.
  useEffect(() => {
    const q = text.trim();
    if (q === params.q || q === lastSent.current) return;
    const timer = window.setTimeout(() => {
      lastSent.current = q;
      // Starting a search adds a history entry (Back returns to the full
      // list); refining it replaces the entry instead of one per keystroke.
      navigate({ ...params, q }, params.q === "" ? "push" : "replace");
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [text, params, navigate]);

  const clearSearch = () => {
    setText("");
    lastSent.current = "";
    navigate({ ...params, q: "" }, "push");
  };

  const total = counts.fridge + counts.freezer + counts.pantry;
  const chips: { value: StorageLocation | null; label: string; count: number }[] = [
    { value: null, label: "All", count: total },
    ...STORAGE_LOCATIONS.map((l) => ({ value: l.value, label: l.label, count: counts[l.value] })),
  ];

  return (
    <div className="space-y-2">
      <form
        role="search"
        className="relative"
        onSubmit={(e) => {
          // Enter searches straight away, without waiting for the debounce.
          e.preventDefault();
          const q = text.trim();
          if (q !== params.q) {
            lastSent.current = q;
            navigate({ ...params, q }, params.q === "" ? "push" : "replace");
          }
        }}
      >
        <Search
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <input
          type="search"
          aria-label="Search items"
          placeholder="Search items or categories"
          enterKeyHint="search"
          autoComplete="off"
          maxLength={MAX_SEARCH_LENGTH}
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="h-10 w-full rounded-lg border border-input bg-background pr-10 pl-9 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-search-cancel-button]:hidden"
        />
        {text && (
          <button
            type="button"
            onClick={clearSearch}
            aria-label="Clear search"
            className="absolute top-1/2 right-1 flex size-8 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        )}
      </form>

      <div
        role="group"
        aria-label="View"
        className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1"
      >
        {INVENTORY_VIEWS.map((v) => {
          const active = params.view === v.value;
          return (
            <button
              key={v.value}
              type="button"
              aria-pressed={active}
              onClick={() => !active && navigate({ ...params, view: v.value }, "push")}
              className={cn(
                "h-8 truncate rounded-md px-1 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground",
                active && "bg-background text-foreground shadow-sm",
              )}
            >
              {v.label}
            </button>
          );
        })}
      </div>

      <div
        role="group"
        aria-label="Location"
        // Scrolls sideways if the chips don't fit on a narrow phone.
        className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {chips.map((chip) => {
          const active = params.loc === chip.value;
          return (
            <button
              key={chip.label}
              type="button"
              aria-pressed={active}
              onClick={() => !active && navigate({ ...params, loc: chip.value }, "push")}
              className={cn(
                "flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-sm font-medium transition-colors hover:bg-muted",
                active && "border-primary bg-primary text-primary-foreground hover:bg-primary/90",
              )}
            >
              {chip.label}
              <span
                className={cn(
                  "text-xs tabular-nums",
                  active ? "text-primary-foreground/80" : "text-muted-foreground",
                )}
              >
                {chip.count}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
