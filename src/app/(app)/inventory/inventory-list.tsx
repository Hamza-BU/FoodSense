"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRight, Refrigerator, SearchX } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useOptimistic,
  useRef,
  useState,
  useTransition,
} from "react";
import { toast } from "sonner";

import { LOCATION_META } from "@/components/storage-locations";
import { Button } from "@/components/ui/button";
import { useHouseholdRealtime } from "@/hooks/use-household-realtime";
import { useToday } from "@/hooks/use-today";
import type { CalendarDate } from "@/lib/expiry";
import {
  daysUntilExpiry,
  expiryBadgeLabel,
  expiryTone,
  groupByExpiry,
  type ExpiryTone,
} from "@/lib/expiry-status";
import type { CategoryOption, InventoryListItem } from "@/lib/inventory";
import type { HouseholdShelfLife } from "@/lib/adaptive-expiry";
import {
  applyChange,
  broadcastRow,
  changeFromBroadcast,
  describeChange,
  liveListFrom,
  optimisticChange,
  replayChanges,
  summarizeChanges,
  TOAST_BATCH_MS,
  type ItemAction,
  type ItemBroadcast,
  type ItemChange,
  type LiveList,
  type NameLookups,
} from "@/lib/inventory-live";
import {
  countByLocation,
  filterItems,
  groupByCategory,
  groupByLocation,
  inventoryHref,
  matchesSearch,
  summarizeItems,
  type InventoryParams,
  type Section,
} from "@/lib/inventory-view";
import {
  deleteItem,
  markItemPartlyUsed,
  markItemUsed,
  moveItem,
  undoItemAction,
  wasteItem,
  type ItemActionResult,
  type UndoToken,
} from "@/lib/item-actions";
import { cn } from "@/lib/utils";

import { DigestBanner, type BannerDigest } from "./digest-banner";
import { formatQuantity } from "./format";
import { InventoryControls, type Navigate } from "./inventory-controls";
import { ItemSheet } from "./item-sheet";

// The /inventory list, live.
//
// - The server sends the household's active items matching the search (every
//   location). Here they're filtered by location, counted for the chips and
//   grouped for the current view, with the same pure helpers as before.
// - Changes from other members arrive over realtime (useHouseholdRealtime)
//   and are applied to the list straight away (applyChange; stale versions
//   are ignored). Our own actions are shown at once with useOptimistic and
//   rolled back if the server action fails.
// - Grouping, badges and the summary depend on "today", so they're worked out
//   in the browser with the device's local date, not on the server (UTC).

/** How long realtime changes are kept to re-apply on top of a fresh server list. */
const RECENT_CHANGE_MS = 10_000;

const TONE_CLASSES: Record<ExpiryTone, string> = {
  danger: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300",
  warning: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300",
  neutral: "bg-muted text-muted-foreground",
};

/** Header height (3rem + 1px border + iOS safe area): the controls stick just below it. */
const STICKY_TOP = "top-[calc(3rem+1px+env(safe-area-inset-top))]";

/** A household member, for owner names and "who changed it" toasts. */
export type MemberName = { id: string; name: string | null };

export function InventoryView({
  householdId,
  currentUserId,
  members,
  params,
  items,
  categories,
  shelfLife,
  digest,
}: {
  householdId: string;
  currentUserId: string;
  members: MemberName[];
  params: InventoryParams;
  /** Active items matching the search, in every location (soonest expiry first). */
  items: InventoryListItem[];
  categories: CategoryOption[];
  shelfLife: HouseholdShelfLife;
  /** The user's latest expiry digest; the banner shows it only if it's for today. */
  digest: BannerDigest | null;
}) {
  const router = useRouter();
  const today = useToday();
  const [pending, startTransition] = useTransition();
  const [, startAction] = useTransition();
  // The sheet keeps showing the last selected item while it animates closed.
  const [selected, setSelected] = useState<InventoryListItem | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  // Next keeps this page (hidden) when you navigate away and restores it when
  // you return. An item sheet left open (e.g. browser Back while it was open)
  // shouldn't still be open then: close it when the page is hidden.
  useLayoutEffect(() => {
    return () => setSheetOpen(false);
  }, []);

  // ---- live list: server items + realtime changes
  const [live, setLive] = useState<LiveList>(() => liveListFrom(items));
  const [recent, setRecent] = useState<ItemChange[]>([]);
  const [serverItems, setServerItems] = useState(items);
  if (items !== serverItems) {
    // A fresh server render (navigation, refresh, or after our own action).
    // It's the truth as of its render; changes from the last few seconds are
    // re-applied in case they committed after it (stale ones are skipped).
    setServerItems(items);
    setLive(replayChanges(items, recent, params.q));
  }

  // Our own actions show at once; React drops these when the action finishes,
  // which rolls back a failed one. By then the server's version (realtime echo
  // or the refreshed props) has the same version number, so nothing flickers.
  const [shown, addOptimistic] = useOptimistic(live, (state: LiveList, change: ItemChange) =>
    applyChange(state, change, params.q),
  );

  const names: NameLookups = useMemo(
    () => ({
      categories: Object.fromEntries(categories.map((c) => [c.slug, c.name])),
      people: Object.fromEntries(members.map((m) => [m.id, m.name])),
    }),
    [categories, members],
  );

  // Toasts for other people's changes are batched per person: a burst (e.g.
  // 12 items added from a receipt) becomes ONE toast, "Sam added 12 items".
  const pendingToasts = useRef(
    new Map<string, { actor: string; changes: ItemBroadcast[]; timer: number }>(),
  );
  useEffect(() => {
    const pending = pendingToasts.current;
    return () => {
      for (const batch of pending.values()) window.clearTimeout(batch.timer);
      pending.clear();
    };
  }, []);

  function queueToast(actorKey: string, actor: string, broadcast: ItemBroadcast) {
    const pending = pendingToasts.current;
    const batch = pending.get(actorKey);
    if (batch) {
      batch.changes.push(broadcast);
      return;
    }
    const timer = window.setTimeout(() => {
      const done = pending.get(actorKey);
      pending.delete(actorKey);
      if (!done) return;
      const { message, description } = summarizeChanges(done.changes, done.actor);
      toast(message, description ? { description } : undefined);
    }, TOAST_BATCH_MS);
    pending.set(actorKey, { actor, changes: [broadcast], timer });
  }

  function onRealtimeChange(broadcast: ItemBroadcast) {
    const change = changeFromBroadcast(broadcast, names);
    setLive((current) => applyChange(current, change, params.q));
    setRecent((current) => [...current, change]);
    setTimeout(
      () => setRecent((current) => current.filter((c) => c !== change)),
      RECENT_CHANGE_MS,
    );

    const actorId = broadcastRow(broadcast).updated_by;
    const byMe = actorId !== null && actorId === currentUserId;
    const sheetShowsIt = sheetOpen && selected?.id === change.id;
    const gone = !change.item || !matchesSearch(change.item, params.q);
    if (sheetShowsIt && gone) setSheetOpen(false);
    if (byMe) return; // our own change (this or another device): no toast

    const actor = (actorId && names.people[actorId]) || "Someone";
    if (!sheetShowsIt) {
      queueToast(actorId ?? "", actor, broadcast);
      return;
    }
    // The item open in the sheet changed: say so right away.
    const message = describeChange(broadcast, actor);
    if (gone) toast(message, { description: "The item you had open was closed." });
    else toast(message, { description: "The details you're looking at were updated." });
  }

  useHouseholdRealtime(householdId, {
    onChange: onRealtimeChange,
    // Reconnected or back in the foreground: refetch once to catch anything missed.
    onResync: () => router.refresh(),
  });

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

  function undo(token: UndoToken) {
    void undoItemAction(token).then((result) => {
      if (result.ok) {
        toast.success(result.message);
      } else {
        toast.error(result.error);
        if (result.conflict) router.refresh();
      }
    });
  }

  /** Runs an item action from the sheet: shown at once, rolled back if it fails. */
  function runAction(item: InventoryListItem, action: ItemAction) {
    setSheetOpen(false);
    startAction(async () => {
      addOptimistic(optimisticChange(item, action));
      let result: ItemActionResult;
      try {
        result = await callItemAction(item, action);
      } catch (error) {
        console.error("item action failed", error);
        toast.error("Couldn't save that. Check your connection and try again.");
        return;
      }
      if (result.ok) {
        const token = result.undo;
        toast.success(
          result.message,
          token
            ? { duration: 5000, action: { label: "Undo", onClick: () => undo(token) } }
            : undefined,
        );
      } else {
        toast.error(result.error);
        if (result.conflict) router.refresh();
      }
    });
  }

  const counts = countByLocation(shown.items);
  const visibleItems = filterItems(shown.items, params);
  // The open item as it is now (live); the snapshot while the sheet closes.
  const liveSelected = selected
    ? shown.items.find((item) => item.id === selected.id)
    : undefined;

  const householdIsEmpty = !params.q && shown.items.length === 0;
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
        <Summary items={visibleItems} today={today} />
      </div>

      <div
        // Bottom padding keeps the last row clear of the floating add button.
        className={cn("pt-4 pb-20 transition-opacity", pending && "opacity-60")}
        aria-busy={pending}
      >
        {visibleItems.length === 0 ? (
          <NoResults params={params} navigate={navigate} />
        ) : !today ? (
          // The device's date is only known after hydration.
          <InventoryListSkeleton />
        ) : (
          <Sections
            sections={sectionsFor(params, visibleItems, categories, today)}
            today={today}
            onOpen={openItem}
          />
        )}
      </div>

      <ItemSheet
        item={liveSelected ?? selected}
        // Closes by itself if the item leaves the list.
        open={sheetOpen && liveSelected !== undefined}
        onOpenChange={setSheetOpen}
        shelfLife={shelfLife}
        onAction={runAction}
      />
    </>
  );
}

function callItemAction(item: InventoryListItem, action: ItemAction): Promise<ItemActionResult> {
  const ref = { itemId: item.id, version: item.version };
  switch (action.kind) {
    case "used":
      return markItemUsed(ref);
    case "partly_used":
      return markItemPartlyUsed({ ...ref, amount: action.amount });
    case "wasted":
      return wasteItem(
        action.amount === "all"
          ? { ...ref, mode: "all" }
          : { ...ref, mode: "some", amount: action.amount },
      );
    case "moved":
      return moveItem({ ...ref, location: action.location, today: action.today });
    case "deleted":
      return deleteItem(ref);
  }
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
