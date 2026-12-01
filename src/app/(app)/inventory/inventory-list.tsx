"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRight, Refrigerator, SearchX } from "lucide-react";
import { useCallback, useState, useTransition } from "react";

import { LOCATION_META } from "@/components/storage-locations";
import { Button } from "@/components/ui/button";
import { useToday } from "@/hooks/use-today";
import type { CalendarDate } from "@/lib/expiry";
import {
  daysUntilExpiry,
  expiryBadgeLabel,
  expiryTone,
  groupByExpiry,
  type ExpiryTone,
} from "@/lib/expiry-status";
import type { CategoryOption, InventoryListItem, ShelfLifeTable } from "@/lib/inventory";
import {
  groupByCategory,
  groupByLocation,
  inventoryHref,
  summarizeItems,
  type InventoryParams,
  type Section,
  type StorageLocation,
} from "@/lib/inventory-view";
import { cn } from "@/lib/utils";

import { DigestBanner, type BannerDigest } from "./digest-banner";
import { formatQuantity } from "./format";
import { InventoryControls, type Navigate } from "./inventory-controls";
import { ItemSheet } from "./item-sheet";

// The /inventory list. The server has already applied the search and the
// location filter (see getActiveItems); here the items are grouped for the
// current view. Grouping, badges and the summary depend on "today", so they're
// worked out in the browser with the device's local date, not on the server
// (which runs in UTC).

const TONE_CLASSES: Record<ExpiryTone, string> = {
  danger: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300",
  warning: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300",
  neutral: "bg-muted text-muted-foreground",
};

/** Header height (3rem + 1px border + iOS safe area): the controls stick just below it. */
const STICKY_TOP = "top-[calc(3rem+1px+env(safe-area-inset-top))]";

export function InventoryView({
  params,
  items,
  counts,
  categories,
  shelfLife,
  digest,
}: {
  params: InventoryParams;
  items: InventoryListItem[];
  /** Matching items per location, ignoring the location filter. */
  counts: Record<StorageLocation, number>;
  categories: CategoryOption[];
  shelfLife: ShelfLifeTable;
  /** The user's latest expiry digest; the banner shows it only if it's for today. */
  digest: BannerDigest | null;
}) {
  const router = useRouter();
  const today = useToday();
  const [pending, startTransition] = useTransition();
  // The sheet keeps showing the last selected item while it animates closed.
  const [selected, setSelected] = useState<InventoryListItem | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  // A transition keeps the current list on screen (dimmed) while the server
  // renders the new one, so the controls never unmount mid-typing.
  const navigate: Navigate = useCallback(
    (next, mode) => {
      const href = inventoryHref(next);
      startTransition(() => {
        if (mode === "push") router.push(href, { scroll: false });
        else router.replace(href, { scroll: false });
      });
    },
    [router],
  );

  const householdIsEmpty =
    !params.q && counts.fridge + counts.freezer + counts.pantry === 0;
  if (householdIsEmpty) return <EmptyState />;

  const openItem = (item: InventoryListItem) => {
    setSelected(item);
    setSheetOpen(true);
  };

  const isDefaultView = params.view === "expiring" && !params.loc && !params.q;

  return (
    <>
      {digest && (
        <DigestBanner
          digest={digest}
          onShow={
            isDefaultView
              ? undefined
              : () => navigate({ view: "expiring", loc: null, q: "" }, "push")
          }
        />
      )}
      <div
        className={cn(
          "sticky z-20 -mx-4 space-y-2 border-b bg-background/95 px-4 pt-2 pb-3 backdrop-blur supports-[backdrop-filter]:bg-background/85",
          STICKY_TOP,
        )}
      >
        <InventoryControls params={params} counts={counts} navigate={navigate} />
        <Summary items={items} today={today} />
      </div>

      <div
        // Bottom padding keeps the last row clear of the floating add button.
        className={cn("pt-4 pb-20 transition-opacity", pending && "opacity-60")}
        aria-busy={pending}
      >
        {items.length === 0 ? (
          <NoResults params={params} navigate={navigate} />
        ) : !today ? (
          // The device's date is only known after hydration.
          <InventoryListSkeleton />
        ) : (
          <Sections
            sections={sectionsFor(params, items, categories, today)}
            today={today}
            onOpen={openItem}
          />
        )}
      </div>

      <ItemSheet
        item={selected}
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        shelfLife={shelfLife}
      />
    </>
  );
}

function sectionsFor(
  params: InventoryParams,
  items: InventoryListItem[],
  categories: CategoryOption[],
  today: CalendarDate,
): Section<InventoryListItem>[] {
  switch (params.view) {
    case "location":
      return groupByLocation(items);
    case "category":
      return groupByCategory(items, categories);
    default:
      return groupByExpiry(items, today);
  }
}

function Summary({ items, today }: { items: InventoryListItem[]; today: CalendarDate | null }) {
  if (!today) return <p className="h-5" aria-hidden="true" />;
  const { total, expiringSoon, expired } = summarizeItems(items, today);
  const parts = [`${total} ${total === 1 ? "item" : "items"}`];
  if (expiringSoon > 0) parts.push(`${expiringSoon} expiring in the next 3 days`);
  if (expired > 0) parts.push(`${expired} expired`);
  return (
    <p className="truncate text-sm text-muted-foreground" aria-live="polite">
      {parts.join(" · ")}
    </p>
  );
}

function Sections({
  sections,
  today,
  onOpen,
}: {
  sections: Section<InventoryListItem>[];
  today: CalendarDate;
  onOpen: (item: InventoryListItem) => void;
}) {
  return (
    <div className="space-y-6">
      {sections.map((section) => (
        <section key={section.key} aria-labelledby={`section-${section.key}`}>
          <h2
            id={`section-${section.key}`}
            className="mb-2 text-sm font-semibold tracking-wide text-muted-foreground uppercase"
          >
            {section.label}
            <span className="ml-1.5 font-normal">({section.items.length})</span>
          </h2>
          <ul className="divide-y overflow-hidden rounded-xl border bg-card">
            {section.items.map((item) => (
              <InventoryRow key={item.id} item={item} today={today} onOpen={() => onOpen(item)} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** One item; the same row (and sheet) in every view. */
function InventoryRow({
  item,
  today,
  onOpen,
}: {
  item: InventoryListItem;
  today: CalendarDate;
  onOpen: () => void;
}) {
  const location = LOCATION_META[item.location];
  const LocationIcon = location.icon;
  const tone = expiryTone(daysUntilExpiry(item.expiryDate, today));

  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full items-center gap-3 px-3 py-3 text-left transition-colors hover:bg-muted/60 focus-visible:bg-muted focus-visible:outline-none active:bg-muted"
      >
        <span
          className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground"
          title={location.label}
        >
          <LocationIcon className="size-4" aria-hidden="true" />
          <span className="sr-only">{location.label}</span>
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{item.name}</span>
          <span className="block truncate text-sm text-muted-foreground">
            {formatQuantity(item.quantity, item.unit)} · {item.categoryName}
            {item.ownerName && <> · {item.ownerName}</>}
          </span>
        </span>
        <span
          className={cn(
            "shrink-0 rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap",
            TONE_CLASSES[tone],
          )}
        >
          {expiryBadgeLabel(item.expiryDate, today)}
        </span>
        <ChevronRight
          className="-mr-1 size-4 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
      </button>
    </li>
  );
}

function NoResults({ params, navigate }: { params: InventoryParams; navigate: Navigate }) {
  const where = params.loc ? LOCATION_META[params.loc].label.toLowerCase() : null;
  return (
    <div className="flex flex-col items-center rounded-xl border border-dashed px-6 py-10 text-center">
      <SearchX className="size-8 text-muted-foreground" aria-hidden="true" />
      {params.q ? (
        <>
          <p className="mt-3 font-semibold">
            No items match &lsquo;{params.q}&rsquo;{where ? ` in the ${where}` : ""}
          </p>
          <Button
            variant="outline"
            className="mt-4 h-10 px-4"
            onClick={() => navigate({ ...params, q: "" }, "push")}
          >
            Clear search
          </Button>
        </>
      ) : (
        <>
          <p className="mt-3 font-semibold">Nothing in the {where ?? "inventory"}</p>
          <Button
            variant="outline"
            className="mt-4 h-10 px-4"
            onClick={() => navigate({ ...params, loc: null }, "push")}
          >
            Show all locations
          </Button>
        </>
      )}
    </div>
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
