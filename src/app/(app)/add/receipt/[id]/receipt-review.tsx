"use client";

import { useRouter } from "next/navigation";
import {
  CalendarClock,
  ChevronDown,
  Loader2,
  ReceiptText,
  Sparkles,
  TriangleAlert,
} from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { LocationWarning, UNIT_LABELS } from "@/components/item-form";
import { STORAGE_LOCATIONS } from "@/components/storage-locations";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { ITEM_UNITS, type ItemUnit } from "@/db/constants";
import type { StorageLocation } from "@/db/schema";
import { useToday } from "@/hooks/use-today";
import {
  formatCalendarDate,
  isCalendarDate,
  predictExpiryDate,
  resolveShelfLifeDays,
  type CalendarDate,
} from "@/lib/expiry";
import { daysUntilExpiry, relativeDays } from "@/lib/expiry-status";
import type { CategoryOption } from "@/lib/inventory";
import type { HouseholdShelfLife } from "@/lib/adaptive-expiry";
import {
  draftLineErrors,
  includedByDefault,
  isAlreadyExpired,
  MAX_STORE_NAME,
  parsePriceInput,
  parseQuantityInput,
  predictLineExpiry,
  priceInputValue,
  type DraftField,
} from "@/lib/receipt-review";
import { confirmReceipt } from "@/lib/receipt-review-actions";
import type { ReceiptLineView, ReceiptView } from "@/lib/receipts";
import { cn } from "@/lib/utils";

// The review screen for a parsed receipt: food lines as a checklist, each
// editable in place; non-food lines tucked away. Food starts checked unless
// it would already be expired (an old receipt: the fruit is probably gone);
// a note then offers "Use today's date", which re-checks those lines. "Add N items"
// sends only the checked lines to confirmReceipt, which recomputes every
// expiry on the server: the expiry shown here is only a preview.

/** Lines below this confidence are highlighted so the user checks them. */
const LOW_CONFIDENCE = 0.6;

type Draft = {
  id: string;
  rawText: string;
  /** Which section it's in (the AI's food/non-food call, after corrections). */
  food: boolean;
  /**
   * null = automatic (includedByDefault: food that isn't already expired),
   * so it follows the purchase date. Ticking or editing the line fixes it.
   */
  included: boolean | null;
  name: string;
  categorySlug: string;
  quantity: string;
  unit: ItemUnit;
  location: StorageLocation;
  /** The user picked the location: changing the category won't move it. */
  locationChosen: boolean;
  price: string;
  remembered: boolean;
  lowConfidence: boolean;
};

function toDraft(line: ReceiptLineView, categories: CategoryOption[]): Draft {
  const category = categories.find((c) => c.slug === line.categorySlug);
  return {
    id: line.id,
    rawText: line.rawText,
    food: line.isFood,
    included: null,
    name: line.name ?? "",
    categorySlug: category?.slug ?? "",
    quantity: String(line.quantity),
    unit: line.unit,
    // A remembered location (e.g. bananas → pantry) wins over the category's.
    location: line.suggestedLocation ?? category?.defaultLocation ?? "fridge",
    // Remembered = chosen: changing the category won't move it.
    locationChosen: line.suggestedLocation !== null,
    price: priceInputValue(line.priceCents),
    remembered: line.appliedCorrection,
    lowConfidence: line.confidence < LOW_CONFIDENCE,
  };
}

export function ReceiptReview({
  view,
  categories,
  shelfLife,
  onConfirmed,
  onAlreadyConfirmed,
}: {
  view: ReceiptView;
  categories: CategoryOption[];
  shelfLife: HouseholdShelfLife;
  /**
   * The items were added. The parent switches to the "Added N items" view,
   * so coming back to this page later (Next keeps it, hidden) never shows a
   * review that's already been confirmed.
   */
  onConfirmed: (added: { count: number; storeName: string | null }) => void;
  /** Someone (or another tab) confirmed it first: the parent reloads its status. */
  onAlreadyConfirmed: () => void;
}) {
  const router = useRouter();
  const today = useToday();
  const [drafts, setDrafts] = useState(() => view.lines.map((line) => toDraft(line, categories)));
  const [storeName, setStoreName] = useState(view.storeName ?? "");
  // null = not touched: the receipt's date, else the device's today.
  const [purchaseDateInput, setPurchaseDateInput] = useState<string | null>(null);
  const [showNotAdded, setShowNotAdded] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();

  const purchaseDate = purchaseDateInput ?? view.purchaseDate ?? today ?? "";
  const purchaseDateOk = isCalendarDate(purchaseDate) && (!today || purchaseDate <= today);
  const expiryOf = (d: Draft) =>
    predictLineExpiry({
      categorySlug: d.categorySlug,
      location: d.location,
      purchaseDate,
      rules: shelfLife.rules[d.categorySlug],
    });
  const isIncluded = (d: Draft) => d.included ?? includedByDefault(d.food, expiryOf(d), today);

  const included = drafts.filter(isIncluded);
  const foodDrafts = drafts.filter((d) => d.food);
  const otherDrafts = drafts.filter((d) => !d.food);
  const notAddedCount = otherDrafts.filter((d) => !isIncluded(d)).length;
  // Food that would already be expired with this purchase date.
  const expiredCount = foodDrafts.filter((d) => isAlreadyExpired(expiryOf(d), today)).length;

  function update(id: string, change: Partial<Draft>) {
    setDrafts((current) =>
      current.map((d) => {
        if (d.id !== id) return d;
        // Editing a line fixes its checkbox as it is now, so the row never
        // collapses mid-edit (e.g. a category change that makes it expired).
        const fixed =
          "included" in change || d.included !== null ? {} : { included: isIncluded(d) };
        return { ...d, ...fixed, ...change };
      }),
    );
  }

  /** "Use today's date": also re-checks lines that were unchecked for being expired. */
  function switchToToday() {
    if (!today) return;
    setPurchaseDateInput(today);
    setDrafts((current) =>
      current.map((d) =>
        d.food && d.included === false && isAlreadyExpired(expiryOf(d), today)
          ? { ...d, included: null }
          : d,
      ),
    );
  }

  const rowState = (d: Draft) => ({
    included: isIncluded(d),
    expired: isAlreadyExpired(expiryOf(d), today),
  });

  function submit() {
    setFormError(null);
    const invalid = included.find((d) => Object.keys(draftLineErrors(d)).length > 0);
    if (!purchaseDateOk || invalid) {
      setShowErrors(true);
      if (invalid && !invalid.food) setShowNotAdded(true);
      const target = invalid ? `line-${invalid.id}` : "purchase-date";
      requestAnimationFrame(() =>
        document.getElementById(target)?.scrollIntoView({ behavior: "smooth", block: "center" }),
      );
      setFormError(
        !purchaseDateOk ? "Check the purchase date." : "Some items need a name, category or amount.",
      );
      return;
    }

    startSaving(async () => {
      try {
        const result = await confirmReceipt({
          receiptId: view.id,
          storeName,
          purchaseDate,
          lines: included.map((d) => ({
            lineId: d.id,
            name: d.name,
            categorySlug: d.categorySlug,
            quantity: parseQuantityInput(d.quantity) ?? 0,
            unit: d.unit,
            location: d.location,
            priceCents: parsePriceInput(d.price) ?? null,
          })),
          // Left out because they'd already be expired: not an AI mistake.
          expiredLineIds: drafts
            .filter((d) => !isIncluded(d) && isAlreadyExpired(expiryOf(d), today))
            .map((d) => d.id),
        });
        if (result.ok) {
          toast.success(result.message);
          onConfirmed({ count: result.count, storeName: storeName.trim() || null });
          router.push("/inventory");
        } else if (result.alreadyConfirmed) {
          toast(result.error);
          onAlreadyConfirmed();
          router.push("/inventory");
        } else {
          setFormError(result.error);
        }
      } catch (error) {
        console.error("confirmReceipt failed", error);
        setFormError("Couldn't add the items. Check your connection and try again.");
      }
    });
  }

  const rowProps = { categories, shelfLife, purchaseDate, today, showErrors, update };
  const busy = saving;

  return (
    <div className="space-y-4 pb-28">
      {/* Store + date */}
      <div className="space-y-3 rounded-xl border bg-card p-4">
        <div className="flex items-center gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
            <ReceiptText className="size-5" aria-hidden="true" />
          </span>
          <Input
            aria-label="Store"
            placeholder="Store name"
            value={storeName}
            maxLength={MAX_STORE_NAME}
            onChange={(e) => setStoreName(e.target.value)}
            className="h-11 text-base font-semibold"
          />
        </div>
        <label className="flex items-center justify-between gap-3 text-sm" htmlFor="purchase-date">
          <span className="text-muted-foreground">
            Bought on{!view.purchaseDate && " (not on the receipt)"}
          </span>
          <Input
            id="purchase-date"
            type="date"
            value={purchaseDate}
            max={today ?? undefined}
            onChange={(e) => setPurchaseDateInput(e.target.value)}
            aria-invalid={showErrors && !purchaseDateOk ? true : undefined}
            className="h-11 w-auto text-base"
          />
        </label>
      </div>

      {/* Old receipt: short-lived food would already be expired */}
      {expiredCount > 0 && today && isCalendarDate(purchaseDate) && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100"
        >
          <CalendarClock className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <div className="min-w-0 flex-1 space-y-2">
            <p>
              This receipt is from{" "}
              <strong>{formatCalendarDate(purchaseDate, { day: "numeric", month: "short" })}</strong>,
              so {expiredCount} {expiredCount === 1 ? "item would" : "items would"} already be
              expired. {expiredCount === 1 ? "It's" : "They're"} unticked unless you tick{" "}
              {expiredCount === 1 ? "it" : "them"}. Still have {expiredCount === 1 ? "it" : "them"}?
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-10 bg-background px-3"
              onClick={switchToToday}
            >
              Use today&apos;s date
            </Button>
          </div>
        </div>
      )}

      {/* Food: a checklist */}
      <section aria-labelledby="food-heading" className="space-y-2">
        <h2 id="food-heading" className="text-sm font-semibold text-muted-foreground">
          Food ({foodDrafts.length})
        </h2>
        {foodDrafts.length === 0 ? (
          <p className="rounded-xl border p-4 text-sm text-muted-foreground">
            We didn&apos;t find any food on this receipt. Tick items below to add them.
          </p>
        ) : (
          <ul className="space-y-2">
            {foodDrafts.map((draft) => (
              <ReviewRow key={draft.id} draft={draft} {...rowState(draft)} {...rowProps} />
            ))}
          </ul>
        )}
      </section>

      {/* Non-food: collapsed */}
      {otherDrafts.length > 0 && (
        <section className="space-y-2">
          <button
            type="button"
            className="flex h-11 w-full items-center justify-between rounded-xl border bg-card px-4 text-sm font-medium"
            aria-expanded={showNotAdded}
            onClick={() => setShowNotAdded((v) => !v)}
          >
            Not added ({notAddedCount})
            <ChevronDown
              className={cn("size-4 transition-transform", showNotAdded && "rotate-180")}
              aria-hidden="true"
            />
          </button>
          {showNotAdded && (
            <>
              <p className="px-1 text-xs text-muted-foreground">
                Bags, tax, discounts and other lines that aren&apos;t food. Tick one to add it.
              </p>
              <ul className="space-y-2">
                {otherDrafts.map((draft) => (
                  <ReviewRow key={draft.id} draft={draft} {...rowState(draft)} {...rowProps} />
                ))}
              </ul>
            </>
          )}
        </section>
      )}

      {/* Sticky above the tab bar */}
      <div className="fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-30 mx-auto max-w-md space-y-2 px-4">
        {formError && (
          <p
            role="alert"
            className="rounded-lg border border-destructive/30 bg-background p-2 text-center text-sm text-destructive shadow"
          >
            {formError}
          </p>
        )}
        <Button
          size="lg"
          className="h-12 w-full text-base shadow-lg"
          disabled={busy || included.length === 0}
          onClick={submit}
        >
          {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
          {included.length === 0
            ? "Choose items to add"
            : `Add ${included.length} ${included.length === 1 ? "item" : "items"}`}
        </Button>
      </div>
    </div>
  );
}

function ReviewRow({
  draft,
  included,
  expired,
  categories,
  shelfLife,
  purchaseDate,
  today,
  showErrors,
  update,
}: {
  draft: Draft;
  /** Checked: the automatic default, or the user's choice. */
  included: boolean;
  /** Its predicted expiry is already past. */
  expired: boolean;
  categories: CategoryOption[];
  shelfLife: HouseholdShelfLife;
  purchaseDate: string;
  today: CalendarDate | null;
  showErrors: boolean;
  update: (id: string, change: Partial<Draft>) => void;
}) {
  const id = draft.id;
  const category = categories.find((c) => c.slug === draft.categorySlug);
  const errors: Partial<Record<DraftField, string>> =
    showErrors && included ? draftLineErrors(draft) : {};
  const label = draft.name.trim() || draft.rawText;

  const checkbox = (
    <label className="-m-2 flex size-11 shrink-0 cursor-pointer items-center justify-center">
      <input
        type="checkbox"
        className="size-6 accent-primary"
        checked={included}
        onChange={(e) => update(id, { included: e.target.checked })}
        aria-label={`Add ${label}`}
      />
    </label>
  );

  if (!included) {
    return (
      <li id={`line-${id}`} className="flex items-center gap-3 rounded-xl border bg-muted/40 px-3 py-2">
        {checkbox}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm text-muted-foreground">{label}</p>
          {expired ? (
            <p className="text-xs font-medium text-amber-800 dark:text-amber-300">
              Already expired · tick to add anyway
            </p>
          ) : (
            draft.name.trim() && (
              <p className="truncate font-mono text-xs text-muted-foreground">{draft.rawText}</p>
            )
          )}
        </div>
        {draft.price && (
          <span className="shrink-0 text-sm text-muted-foreground tabular-nums">${draft.price}</span>
        )}
      </li>
    );
  }

  const shelfLifeDays = category
    ? resolveShelfLifeDays({
        categorySlug: category.slug,
        location: draft.location,
        rules: shelfLife.rules[category.slug],
      })
    : null;

  return (
    <li
      id={`line-${id}`}
      className={cn(
        "space-y-2.5 rounded-xl border bg-card p-3",
        draft.lowConfidence && "border-amber-400 bg-amber-50/60 dark:border-amber-700 dark:bg-amber-950/30",
      )}
    >
      <div className="flex items-center gap-3">
        {checkbox}
        <div className="min-w-0 flex-1">
          <p className="truncate font-mono text-xs text-muted-foreground">{draft.rawText}</p>
          {(draft.remembered || draft.lowConfidence) && (
            <div className="mt-0.5 flex flex-wrap gap-1.5">
              {draft.remembered && (
                <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
                  <Sparkles className="size-3" aria-hidden="true" />
                  Remembered
                </span>
              )}
              {draft.lowConfidence && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-900 dark:text-amber-100">
                  <TriangleAlert className="size-3" aria-hidden="true" />
                  Check this
                </span>
              )}
            </div>
          )}
        </div>
        <div className="relative w-24 shrink-0">
          <span className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-sm text-muted-foreground">
            $
          </span>
          <Input
            aria-label={`Price of ${label}`}
            inputMode="decimal"
            placeholder="0.00"
            value={draft.price}
            onChange={(e) => update(id, { price: e.target.value })}
            aria-invalid={errors.price ? true : undefined}
            className="h-11 pl-6 text-right text-base tabular-nums"
          />
        </div>
      </div>

      <Input
        aria-label="Name"
        placeholder="What is it?"
        value={draft.name}
        maxLength={100}
        onChange={(e) => update(id, { name: e.target.value })}
        aria-invalid={errors.name ? true : undefined}
        className="h-11 text-base font-medium"
      />

      <div className="grid grid-cols-[1fr_4.5rem_5.5rem] gap-2 [&_[data-slot=native-select]]:h-11 [&_[data-slot=native-select]]:text-base">
        <NativeSelect
          aria-label="Category"
          value={draft.categorySlug}
          aria-invalid={errors.categorySlug ? true : undefined}
          onChange={(e) => {
            const slug = e.target.value;
            const next = categories.find((c) => c.slug === slug);
            update(id, {
              categorySlug: slug,
              // Follow the category's usual place unless the user picked one.
              ...(next && !draft.locationChosen ? { location: next.defaultLocation } : {}),
            });
          }}
        >
          <NativeSelectOption value="" disabled>
            Category…
          </NativeSelectOption>
          {categories.map((c) => (
            <NativeSelectOption key={c.slug} value={c.slug}>
              {c.name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <Input
          aria-label="Amount"
          inputMode="decimal"
          value={draft.quantity}
          onChange={(e) => update(id, { quantity: e.target.value })}
          aria-invalid={errors.quantity ? true : undefined}
          className="h-11 text-center text-base tabular-nums"
        />
        <NativeSelect
          aria-label="Unit"
          value={draft.unit}
          onChange={(e) => update(id, { unit: e.target.value as ItemUnit })}
        >
          {ITEM_UNITS.map((u) => (
            <NativeSelectOption key={u} value={u}>
              {UNIT_LABELS[u]}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </div>

      <div role="radiogroup" aria-label="Location" className="grid grid-cols-3 gap-2">
        {STORAGE_LOCATIONS.map(({ value, label: locationLabel, icon: Icon }) => {
          const selected = draft.location === value;
          return (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => update(id, { location: value, locationChosen: true })}
              className={cn(
                "flex h-11 items-center justify-center gap-1.5 rounded-lg border text-sm font-medium transition-colors",
                selected
                  ? "border-primary bg-primary text-primary-foreground"
                  : "bg-background hover:bg-muted",
              )}
            >
              <Icon className="size-4" aria-hidden="true" />
              {locationLabel}
            </button>
          );
        })}
      </div>

      {category && shelfLifeDays && (
        <LocationWarning
          category={category}
          location={draft.location}
          shelfLifeDays={shelfLifeDays}
          expiryFromUser={false}
          onMove={() => update(id, { location: category.defaultLocation, locationChosen: true })}
        />
      )}

      <ExpiryLine
        purchaseDate={purchaseDate}
        today={today}
        days={shelfLifeDays?.days ?? null}
      />

      {Object.keys(errors).length > 0 && (
        <p className="text-sm text-destructive">{Object.values(errors).join(" ")}</p>
      )}
    </li>
  );
}

/** Live preview with the shared helpers; the server recomputes it on save. */
function ExpiryLine({
  purchaseDate,
  today,
  days,
}: {
  purchaseDate: string;
  today: CalendarDate | null;
  days: number | null;
}) {
  if (days === null) {
    return <p className="text-sm text-muted-foreground">Choose a category to see when it expires.</p>;
  }
  if (!today || !isCalendarDate(purchaseDate)) {
    return <p className="h-5 text-sm text-muted-foreground" aria-hidden="true" />;
  }
  const { expiryDate } = predictExpiryDate({ purchaseDate, days });
  const daysLeft = daysUntilExpiry(expiryDate, today);
  return (
    <p className={cn("text-sm text-muted-foreground", daysLeft < 0 && "text-destructive")}>
      {daysLeft < 0 ? "Expired" : "Expires"}{" "}
      <strong className="font-medium text-foreground">
        {formatCalendarDate(expiryDate, { weekday: "short", day: "numeric", month: "short" })}
      </strong>{" "}
      · {relativeDays(daysLeft)}
    </p>
  );
}
