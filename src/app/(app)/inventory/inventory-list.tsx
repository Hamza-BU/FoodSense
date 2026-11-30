"use client";

import Link from "next/link";
import { Refrigerator } from "lucide-react";

import { LOCATION_META } from "@/components/storage-locations";
import { Button } from "@/components/ui/button";
import type { ItemUnit } from "@/db/constants";
import { useToday } from "@/hooks/use-today";
import {
  daysUntilExpiry,
  expiryBadgeLabel,
  expiryTone,
  groupByExpiry,
  type ExpiryTone,
} from "@/lib/expiry-status";
import type { InventoryListItem } from "@/lib/inventory";
import { cn } from "@/lib/utils";

// Grouping and badges depend on "today", so they're worked out here in the
// browser with the device's local date, not on the server (which runs in UTC).

const TONE_CLASSES: Record<ExpiryTone, string> = {
  danger: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300",
  warning: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300",
  neutral: "bg-muted text-muted-foreground",
};

const PLURAL_UNITS: Partial<Record<ItemUnit, [string, string]>> = {
  item: ["item", "items"],
  pack: ["pack", "packs"],
  bunch: ["bunch", "bunches"],
};

function formatQuantity(quantity: number, unit: ItemUnit): string {
  const amount = quantity.toLocaleString(undefined, { maximumFractionDigits: 3 });
  const forms = PLURAL_UNITS[unit];
  if (!forms) return `${amount} ${unit}`;
  return `${amount} ${quantity === 1 ? forms[0] : forms[1]}`;
}

export function InventoryList({ items }: { items: InventoryListItem[] }) {
  const today = useToday();

  if (items.length === 0) return <EmptyState />;
  // The device's date is only known after hydration.
  if (!today) return <InventoryListSkeleton />;

  const groups = groupByExpiry(items, today);

  return (
    // Bottom padding keeps the last row clear of the floating add button.
    <div className="space-y-6 pb-16">
      {groups.map((group) => (
        <section key={group.key} aria-labelledby={`group-${group.key}`}>
          <h2
            id={`group-${group.key}`}
            className="mb-2 text-sm font-semibold tracking-wide text-muted-foreground uppercase"
          >
            {group.label}
            <span className="ml-1.5 font-normal">({group.items.length})</span>
          </h2>
          <ul className="divide-y rounded-xl border bg-card">
            {group.items.map((item) => (
              <InventoryRow key={item.id} item={item} today={today} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function InventoryRow({ item, today }: { item: InventoryListItem; today: string }) {
  const location = LOCATION_META[item.location];
  const LocationIcon = location.icon;
  const tone = expiryTone(daysUntilExpiry(item.expiryDate, today));

  return (
    <li className="flex items-center gap-3 px-3 py-3">
      <span
        className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground"
        title={location.label}
      >
        <LocationIcon className="size-4" aria-hidden="true" />
        <span className="sr-only">{location.label}</span>
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{item.name}</p>
        <p className="truncate text-sm text-muted-foreground">
          {formatQuantity(item.quantity, item.unit)} · {item.categoryName}
          {item.ownerName && <> · {item.ownerName}</>}
        </p>
      </div>
      <span
        className={cn(
          "shrink-0 rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap",
          TONE_CLASSES[tone],
        )}
      >
        {expiryBadgeLabel(item.expiryDate, today)}
      </span>
    </li>
  );
}

function EmptyState() {
  return (
    <div className="flex flex-col items-center rounded-xl border border-dashed px-6 py-12 text-center">
      <span className="flex size-14 items-center justify-center rounded-full bg-primary/10 text-primary">
        <Refrigerator className="size-7" aria-hidden="true" />
      </span>
      <p className="mt-4 text-lg font-semibold">Nothing here yet</p>
      <p className="mt-1 text-sm text-muted-foreground">
        Add what&apos;s in your fridge, freezer and pantry, and we&apos;ll tell you what to
        use up first.
      </p>
      <Button
        size="lg"
        className="mt-6 h-11 px-6 text-base"
        nativeButton={false}
        render={<Link href="/add" />}
      >
        Add food
      </Button>
    </div>
  );
}

export function InventoryListSkeleton() {
  return (
    <div className="space-y-3" aria-hidden="true">
      <div className="h-4 w-24 animate-pulse rounded bg-muted" />
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="h-16 animate-pulse rounded-xl bg-muted" />
      ))}
    </div>
  );
}
