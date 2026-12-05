"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, TriangleAlert } from "lucide-react";
import { startTransition, useActionState, useEffect, useState } from "react";
import { toast } from "sonner";

import { Field, FormMessage, SubmitButton } from "@/components/form-parts";
import { LOCATION_META, STORAGE_LOCATIONS } from "@/components/storage-locations";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { ITEM_UNITS, type ItemUnit } from "@/db/constants";
import type { ExpirySource, StorageLocation } from "@/db/schema";
import { useToday } from "@/hooks/use-today";
import {
  expiryAfterEdit,
  formatCalendarDate,
  isCalendarDate,
  predictExpiryDate,
  type CalendarDate,
  type ShelfLifeResolution,
} from "@/lib/expiry";
import { daysUntilExpiry, relativeDays } from "@/lib/expiry-status";
import {
  adjustmentNote,
  resolveHouseholdDays,
  type HouseholdShelfLife,
  type ShelfLifeAdjustment,
} from "@/lib/adaptive-expiry";
import type { CategoryOption } from "@/lib/inventory";
import {
  addInventoryItem,
  editInventoryItem,
  type ItemFormState,
} from "@/lib/inventory-actions";
import { cn } from "@/lib/utils";

// The item form, used to add an item (/add/manual) and to edit one
// (/inventory/[id]/edit). Expiry previews here use the same pure functions as
// the server, but they're only previews: the server recomputes the expiry.

export const UNIT_LABELS: Record<ItemUnit, string> = {
  item: "item(s)",
  g: "g",
  kg: "kg",
  ml: "ml",
  l: "l",
  oz: "oz",
  lb: "lb",
  pack: "pack(s)",
  bunch: "bunch(es)",
};

const SOURCE_LABELS: Record<ExpirySource, string> = {
  predicted: "Predicted",
  printed: "From the pack",
  manual: "Set by hand",
};

const INITIAL_STATE: ItemFormState = { status: "idle" };

/** The item being edited, as loaded on the server. */
export type EditableItem = {
  id: string;
  version: number;
  name: string;
  categorySlug: string;
  quantity: number;
  unit: ItemUnit;
  location: StorageLocation;
  purchaseDate: CalendarDate;
  expiryDate: CalendarDate;
  expirySource: ExpirySource;
  ownerId: string | null;
  priceCents: number | null;
};

/** Add mode: values to start with (e.g. from a barcode lookup). */
export type ItemPrefill = {
  name?: string;
  categorySlug?: string | null;
  location?: StorageLocation | null;
  unit?: ItemUnit;
  /** Saved on the item and, if we had no details for it, remembered as a product. */
  productBarcode?: string;
  /** A produce PLU code (4-digit base code) we didn't know; remembered on save. */
  pluCode?: string;
  /** The PLU was scanned with the organic "9" prefix. */
  pluOrganic?: boolean;
};

type Props = {
  categories: CategoryOption[];
  /** The household's rules (base + learned), from getHouseholdShelfLife(). */
  shelfLife: HouseholdShelfLife;
  members: { id: string; name: string }[];
} & (
  | {
      mode: "add";
      householdId: string;
      prefill?: ItemPrefill;
      /** Replaces the default "Add another" (which just clears the form). */
      addAnother?: { label: string; onClick: () => void };
      /** Called once the item is saved. */
      onAdded?: () => void;
    }
  | { mode: "edit"; item: EditableItem }
);

function centsToDollars(cents: number | null): string {
  return cents === null ? "" : (cents / 100).toFixed(2);
}

function formatExpiry(date: CalendarDate, today: CalendarDate) {
  return formatCalendarDate(date, {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(date.slice(0, 4) !== today.slice(0, 4) ? { year: "numeric" } : {}),
  });
}

export function ItemForm(props: Props) {
  const { mode, categories, shelfLife, members } = props;
  const item = mode === "edit" ? props.item : null;
  const prefill = mode === "add" ? props.prefill : undefined;
  const router = useRouter();
  const [state, formAction, pending] = useActionState(
    async (prev: ItemFormState, formData: FormData): Promise<ItemFormState> => {
      if (props.mode === "add") {
        const result = await addInventoryItem(prev, formData);
        if (result.status === "success") props.onAdded?.();
        return result;
      }

      const result = await editInventoryItem(prev, formData);
      // Handled here, not in an effect: a successful save bumps the item's
      // version, and the edit page keys this form by version, so the server's
      // refresh remounts the form before an effect would ever see "success".
      if (result.status === "success") {
        toast.success(`Saved ${result.itemName}`);
        router.push("/inventory");
      } else if (result.status === "error" && result.conflict) {
        // The item changed on the server: reload it (the form remounts with
        // the fresh version).
        router.refresh();
      }
      return result;
    },
    INITIAL_STATE,
  );
  const today = useToday();

  const [name, setName] = useState(item?.name ?? prefill?.name ?? "");
  const [categorySlug, setCategorySlug] = useState(
    item?.categorySlug ?? prefill?.categorySlug ?? "",
  );
  const [quantity, setQuantity] = useState(item ? String(item.quantity) : "1");
  const [unit, setUnit] = useState<ItemUnit>(item?.unit ?? prefill?.unit ?? "item");
  const [location, setLocation] = useState<StorageLocation>(
    item?.location ?? prefill?.location ?? "fridge",
  );
  // Once a location is picked (or when editing), choosing a category no
  // longer changes it.
  const [locationChosen, setLocationChosen] = useState(mode === "edit");
  // null = today on this device (only known after hydration).
  const [purchaseDate, setPurchaseDate] = useState<CalendarDate | null>(
    item?.purchaseDate ?? null,
  );
  // Add mode: optional printed date.
  const [usePrinted, setUsePrinted] = useState(false);
  const [printedDate, setPrintedDate] = useState("");
  // Edit mode: a typed expiry date becomes a manual override.
  const [expiryInput, setExpiryInput] = useState(item?.expiryDate ?? "");
  const [expiryTouched, setExpiryTouched] = useState(false);
  const [ownerId, setOwnerId] = useState(item?.ownerId ?? "");
  const [price, setPrice] = useState(centsToDollars(item?.priceCents ?? null));
  // Add mode: the success panel shows for the latest added item until dismissed.
  const [dismissedItemId, setDismissedItemId] = useState<string | null>(null);

  useEffect(() => {
    if (mode === "add" && state.status === "success") {
      toast.success(`Added ${state.itemName}`);
    }
  }, [state, mode]);

  const errors = state.status === "error" ? state.fieldErrors : {};
  const effectivePurchaseDate = purchaseDate ?? today;
  const category = categories.find((c) => c.slug === categorySlug);
  // Barcode adds can arrive without a category (the product's category is
  // unknown): ask for one and block saving until it's chosen.
  const needsCategory =
    mode === "add" && Boolean(prefill?.productBarcode || prefill?.pluCode) && !categorySlug;
  // Same function the server uses to compute the saved expiry.
  const shelfLifeDays = category
    ? resolveHouseholdDays({ categorySlug: category.slug, location, shelfLife })
    : null;

  if (mode === "add" && state.status === "success" && state.itemId !== dismissedItemId) {
    const addAnother = () => {
      setDismissedItemId(state.itemId);
      setName("");
      setCategorySlug("");
      setQuantity("1");
      setUnit("item");
      setUsePrinted(false);
      setPrintedDate("");
      setOwnerId("");
      setPrice("");
      // Keep location and purchase date: the next item is probably from the
      // same shop and going in the same place.
      setLocationChosen(true);
    };

    return (
      <div className="space-y-4 rounded-xl border bg-card p-6 text-center" role="status">
        <CheckCircle2 className="mx-auto size-10 text-primary" aria-hidden="true" />
        <p className="text-lg font-semibold">Added {state.itemName}</p>
        <div className="flex flex-col gap-3">
          {props.mode === "add" && props.addAnother ? (
            <Button size="lg" className="h-11 text-base" onClick={props.addAnother.onClick}>
              {props.addAnother.label}
            </Button>
          ) : (
            <Button size="lg" className="h-11 text-base" onClick={addAnother}>
              Add another
            </Button>
          )}
          <Button
            size="lg"
            variant="outline"
            className="h-11 text-base"
            nativeButton={false}
            render={<Link href="/inventory" />}
          >
            Done
          </Button>
        </div>
      </div>
    );
  }

  // In edit mode, a printed or typed date means the location warning
  // shouldn't promise a short predicted expiry.
  const expiryFromUser =
    mode === "add" ? usePrinted : expiryTouched || item?.expirySource === "printed";

  return (
    <form
      className="space-y-5"
      noValidate
      // Submitted via onSubmit rather than action={...}: a form action makes
      // React reset the form afterwards, which puts controlled selects and
      // date inputs out of sync with state when there's a validation error.
      onSubmit={(e) => {
        e.preventDefault();
        const formData = new FormData(e.currentTarget);
        startTransition(() => formAction(formData));
      }}
    >
      {mode === "add" ? (
        <>
          <input type="hidden" name="householdId" value={props.householdId} />
          <input type="hidden" name="usePrinted" value={String(usePrinted)} />
          <input type="hidden" name="productBarcode" value={prefill?.productBarcode ?? ""} />
          <input type="hidden" name="pluCode" value={prefill?.pluCode ?? ""} />
          <input type="hidden" name="pluOrganic" value={prefill?.pluOrganic ? "true" : ""} />
        </>
      ) : (
        <>
          <input type="hidden" name="itemId" value={props.item.id} />
          <input type="hidden" name="version" value={props.item.version} />
          <input type="hidden" name="expiryTouched" value={String(expiryTouched)} />
        </>
      )}
      <input type="hidden" name="location" value={location} />

      {state.status === "error" && state.formError && (
        <FormMessage error={state.formError} />
      )}

      <Field
        id="name"
        label="Name"
        placeholder="e.g. Greek yogurt"
        autoComplete="off"
        maxLength={100}
        // Focus the name again after "Add another".
        autoFocus={dismissedItemId !== null}
        value={name}
        onChange={(e) => setName(e.target.value)}
        error={errors.name}
      />

      <FormField id="categorySlug" label="Category" error={errors.categorySlug}>
        <NativeSelect
          id="categorySlug"
          name="categorySlug"
          className={cn("w-full", needsCategory && "rounded-lg ring-2 ring-amber-400")}
          value={categorySlug}
          onChange={(e) => {
            const slug = e.target.value;
            setCategorySlug(slug);
            const next = categories.find((c) => c.slug === slug);
            if (next && !locationChosen) setLocation(next.defaultLocation);
          }}
          {...errorProps(errors.categorySlug, "categorySlug")}
          {...(needsCategory && !errors.categorySlug
            ? { "aria-describedby": "categorySlug-hint", "aria-required": true }
            : {})}
        >
          <NativeSelectOption value="" disabled>
            Choose a category
          </NativeSelectOption>
          {categories.map((c) => (
            <NativeSelectOption key={c.slug} value={c.slug}>
              {c.name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        {needsCategory && !errors.categorySlug && (
          <p id="categorySlug-hint" className="text-sm font-medium text-amber-700 dark:text-amber-400">
            Pick a category
          </p>
        )}
      </FormField>

      <div className="grid grid-cols-[1fr_1fr] gap-3">
        <FormField id="quantity" label="Quantity" error={errors.quantity}>
          <Input
            id="quantity"
            name="quantity"
            type="number"
            inputMode="decimal"
            min="0"
            step="any"
            className="h-11 text-base"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
            {...errorProps(errors.quantity, "quantity")}
          />
        </FormField>
        <FormField id="unit" label="Unit" error={errors.unit}>
          <NativeSelect
            id="unit"
            name="unit"
            className="w-full"
            value={unit}
            onChange={(e) => setUnit(e.target.value as ItemUnit)}
            {...errorProps(errors.unit, "unit")}
          >
            {ITEM_UNITS.map((u) => (
              <NativeSelectOption key={u} value={u}>
                {UNIT_LABELS[u]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </FormField>
      </div>

      <div className="space-y-2">
        <Label id="location-label">Location</Label>
        <LocationPicker
          labelledBy="location-label"
          value={location}
          onChange={(next) => {
            setLocation(next);
            setLocationChosen(true);
          }}
        />
        {category && shelfLifeDays && (
          <LocationWarning
            category={category}
            location={location}
            shelfLifeDays={shelfLifeDays}
            expiryFromUser={expiryFromUser}
            onMove={() => {
              setLocation(category.defaultLocation);
              setLocationChosen(true);
            }}
          />
        )}
        {errors.location && <p className="text-sm text-destructive">{errors.location}</p>}
      </div>

      <FormField id="purchaseDate" label="Purchase date" error={errors.purchaseDate}>
        <Input
          id="purchaseDate"
          name="purchaseDate"
          type="date"
          className="h-11 text-base"
          max={today ?? undefined}
          value={effectivePurchaseDate ?? ""}
          onChange={(e) => setPurchaseDate(e.target.value || null)}
          {...errorProps(errors.purchaseDate, "purchaseDate")}
        />
      </FormField>

      <div className="space-y-3 rounded-xl border bg-muted/40 p-4">
        {mode === "add" ? (
          <>
            <ExpiryPreview
              today={today}
              purchaseDate={effectivePurchaseDate}
              category={category}
              location={location}
              shelfLifeDays={shelfLifeDays}
              printedDate={usePrinted ? printedDate : null}
            />
            <label className="flex min-h-11 items-center justify-between gap-3 text-sm font-medium">
              Use printed date instead
              <Switch checked={usePrinted} onCheckedChange={(checked) => setUsePrinted(checked)} />
            </label>
            {usePrinted && (
              <FormField id="printedDate" label="Date on the pack" error={errors.printedDate}>
                <Input
                  id="printedDate"
                  name="printedDate"
                  type="date"
                  className="h-11 bg-background text-base"
                  min={effectivePurchaseDate ?? undefined}
                  value={printedDate}
                  onChange={(e) => setPrintedDate(e.target.value)}
                  {...errorProps(errors.printedDate, "printedDate")}
                />
              </FormField>
            )}
          </>
        ) : (
          <EditExpiry
            item={props.item}
            today={today}
            after={{
              categorySlug,
              location,
              purchaseDate: effectivePurchaseDate ?? props.item.purchaseDate,
            }}
            days={shelfLifeDays?.days ?? 0}
            note={
              category && shelfLifeDays?.adjustment
                ? learnedNote(category, location, shelfLifeDays.adjustment)
                : null
            }
            expiryInput={expiryInput}
            expiryTouched={expiryTouched}
            error={errors.expiryDate}
            onExpiryChange={(value) => {
              setExpiryInput(value);
              setExpiryTouched(true);
            }}
            onReset={() => {
              setExpiryTouched(false);
              setExpiryInput(props.item.expiryDate);
            }}
          />
        )}
      </div>

      <FormField id="ownerId" label="Whose is it?" error={errors.ownerId}>
        <NativeSelect
          id="ownerId"
          name="ownerId"
          className="w-full"
          value={ownerId}
          onChange={(e) => setOwnerId(e.target.value)}
          {...errorProps(errors.ownerId, "ownerId")}
        >
          <NativeSelectOption value="">Shared</NativeSelectOption>
          {members.map((m) => (
            <NativeSelectOption key={m.id} value={m.id}>
              {m.name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </FormField>

      <FormField id="price" label="Price (optional)" error={errors.price}>
        <div className="relative">
          <span
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          >
            $
          </span>
          <Input
            id="price"
            name="price"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            placeholder="0.00"
            className="h-11 pl-7 text-base"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            {...errorProps(errors.price, "price")}
          />
        </div>
      </FormField>

      {mode === "add" ? (
        <div
          className={cn(
            // Prefilled (scan) forms: keep the button on screen above the tab
            // bar, so saving is one tap without scrolling.
            prefill &&
              "sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] z-10 -mx-4 border-t bg-background/95 px-4 py-3 backdrop-blur supports-[backdrop-filter]:bg-background/85",
          )}
        >
          <SubmitButton
            pending={pending}
            label={needsCategory ? "Pick a category to add" : "Add item"}
            pendingLabel="Adding…"
            disabled={needsCategory}
          />
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <SubmitButton pending={pending} label="Save changes" pendingLabel="Saving…" />
          <Button
            size="lg"
            variant="ghost"
            className="h-11 text-base"
            nativeButton={false}
            render={<Link href="/inventory" />}
          >
            Cancel
          </Button>
        </div>
      )}
    </form>
  );
}

/** Big fridge / freezer / pantry segmented control. */
export function LocationPicker({
  value,
  onChange,
  labelledBy,
  disabledValue,
}: {
  value: StorageLocation | null;
  onChange: (location: StorageLocation) => void;
  labelledBy?: string;
  /** A location that can't be picked (e.g. where the item already is). */
  disabledValue?: StorageLocation;
}) {
  return (
    <ToggleGroup
      aria-labelledby={labelledBy}
      className="grid w-full grid-cols-3 gap-2"
      value={value ? [value] : []}
      onValueChange={(next: string[]) => {
        // Ignore taps that would deselect the current location.
        const picked = next[0] as StorageLocation | undefined;
        if (picked) onChange(picked);
      }}
    >
      {STORAGE_LOCATIONS.map(({ value: v, label, icon: Icon }) => (
        <ToggleGroupItem
          key={v}
          value={v}
          variant="outline"
          disabled={v === disabledValue}
          className="h-16 flex-col gap-1 text-sm aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground aria-pressed:hover:bg-primary/90 aria-pressed:hover:text-primary-foreground"
        >
          <Icon className="size-5" aria-hidden="true" />
          {label}
          {v === disabledValue && <span className="sr-only">(current)</span>}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

/** aria attributes linking a control to its error message. */
function errorProps(error: string | undefined, id: string) {
  return error
    ? { "aria-invalid": true as const, "aria-describedby": `${id}-error` }
    : {};
}

function FormField({
  id,
  label,
  error,
  children,
}: {
  id: string;
  label: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      {/* Taller, phone-friendly selects. */}
      <div className="[&_[data-slot=native-select]]:h-11 [&_[data-slot=native-select]]:text-base">
        {children}
      </div>
      {error && (
        <p id={`${id}-error`} className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * Shown when the category has no shelf-life rule for the chosen location
 * (raw meat in the pantry). Doesn't block saving; offers a one-tap move to the
 * category's usual location.
 */
export function LocationWarning({
  category,
  location,
  shelfLifeDays,
  expiryFromUser,
  onMove,
}: {
  category: CategoryOption;
  location: StorageLocation;
  shelfLifeDays: ShelfLifeResolution;
  /** The expiry is a printed or typed date, so the prediction doesn't apply. */
  expiryFromUser: boolean;
  onMove: () => void;
}) {
  const { basis, days } = shelfLifeDays;
  if (basis !== "perishable" && basis !== "shortest") return null;

  const where = `the ${location}`;
  let message =
    basis === "perishable"
      ? `${category.name} shouldn't be kept in ${where}.`
      : `${category.name} isn't usually kept in ${where}.`;
  if (!expiryFromUser) {
    message +=
      basis === "perishable"
        ? " We'll set a short expiry to be safe: use it today."
        : ` We'll set a short expiry to be safe: ${days} ${days === 1 ? "day" : "days"}.`;
  }
  const suggested = LOCATION_META[category.defaultLocation];

  return (
    <div
      role="status"
      className="flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100"
    >
      <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-2">
        <p>{message}</p>
        {category.defaultLocation !== location && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-9 bg-background px-3"
            onClick={onMove}
          >
            Move to {suggested.label}
          </Button>
        )}
      </div>
    </div>
  );
}

/** "Adjusted for your household: …" (the household's learned days were used). */
function learnedNote(
  category: CategoryOption,
  location: StorageLocation,
  adjustment: ShelfLifeAdjustment,
): string {
  return adjustmentNote({
    categoryName: category.name,
    location,
    days: adjustment.days,
    baseDays: adjustment.baseDays,
  });
}

/** Add mode: live preview of the predicted (or printed) expiry date. */
function ExpiryPreview({
  today,
  purchaseDate,
  category,
  location,
  shelfLifeDays,
  printedDate,
}: {
  today: CalendarDate | null;
  purchaseDate: CalendarDate | null;
  category: CategoryOption | undefined;
  location: StorageLocation;
  shelfLifeDays: (ShelfLifeResolution & { adjustment: ShelfLifeAdjustment | null }) | null;
  printedDate: string | null;
}) {
  let line: React.ReactNode = "Choose a category to see when it will expire.";
  let basis: string | null = null;
  let expired = false;

  if (printedDate !== null) {
    line = "Enter the date printed on the pack.";
  }

  if (today && purchaseDate && isCalendarDate(purchaseDate)) {
    const printed = printedDate && isCalendarDate(printedDate) ? printedDate : null;

    if (printed || (printedDate === null && shelfLifeDays)) {
      const { expiryDate, expirySource } = predictExpiryDate({
        purchaseDate,
        days: shelfLifeDays?.days ?? 0,
        printedDate: printed,
      });
      const daysLeft = daysUntilExpiry(expiryDate, today);
      expired = daysLeft < 0;
      const verb = expired ? "expired" : "expires";
      line = (
        <>
          {expirySource === "predicted" ? `Predicted: ${verb}` : verb[0].toUpperCase() + verb.slice(1)}{" "}
          <strong>{formatExpiry(expiryDate, today)}</strong> · {relativeDays(daysLeft)}
        </>
      );
      // (No basis line for "perishable"/"shortest": LocationWarning explains those.)
      if (expirySource === "predicted" && category && shelfLifeDays) {
        const { days } = shelfLifeDays;
        const dayWord = days === 1 ? "day" : "days";
        if (shelfLifeDays.basis === "rule" && shelfLifeDays.adjustment) {
          basis = learnedNote(category, location, shelfLifeDays.adjustment);
        } else if (shelfLifeDays.basis === "rule") {
          basis = `${category.name} keeps about ${days} ${dayWord} in the ${location}.`;
        } else if (shelfLifeDays.basis === "fallback") {
          basis = `No shelf-life info for ${category.name}, so using a cautious ${days} ${dayWord}.`;
        }
      }
    }
  }

  return (
    <div aria-live="polite">
      <p className={cn("text-sm", expired && "text-destructive")}>{line}</p>
      {basis && <p className="mt-1 text-xs text-muted-foreground">{basis}</p>}
    </div>
  );
}

/**
 * Edit mode: the expiry date, editable. Typing a date makes it a manual
 * override; otherwise it follows expiryAfterEdit() (recomputed when the
 * category, location or purchase date change, unless it's a printed date).
 */
function EditExpiry({
  item,
  today,
  after,
  days,
  note,
  expiryInput,
  expiryTouched,
  error,
  onExpiryChange,
  onReset,
}: {
  item: EditableItem;
  today: CalendarDate | null;
  after: { categorySlug: string; location: StorageLocation; purchaseDate: CalendarDate };
  days: number;
  /** Shown when a recomputed date used the household's learned days. */
  note: string | null;
  expiryInput: string;
  expiryTouched: boolean;
  error?: string;
  onExpiryChange: (value: string) => void;
  onReset: () => void;
}) {
  const manual = expiryTouched && isCalendarDate(expiryInput) ? expiryInput : null;
  const next = isCalendarDate(after.purchaseDate)
    ? expiryAfterEdit({ before: item, after, manualExpiryDate: manual, days })
    : null;
  const shown = expiryTouched ? expiryInput : (next?.expiryDate ?? item.expiryDate);

  let caption: string | null = null;
  if (next && today) {
    const when = `${relativeDays(daysUntilExpiry(next.expiryDate, today))}`;
    caption =
      next.reason === "manual"
        ? `Set by hand · ${when}`
        : next.reason === "recomputed"
          ? `Predicted again from your changes · ${when}`
          : `${SOURCE_LABELS[item.expirySource]} · ${when}`;
  }

  return (
    <div className="space-y-2">
      <Label htmlFor="expiryDate">Expiry date</Label>
      <Input
        id="expiryDate"
        name="expiryDate"
        type="date"
        className="h-11 bg-background text-base"
        value={shown}
        onChange={(e) => onExpiryChange(e.target.value)}
        {...errorProps(error, "expiryDate")}
      />
      {error && (
        <p id="expiryDate-error" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground" aria-live="polite">
          {caption}
        </p>
        {expiryTouched && (
          <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={onReset}>
            Undo date change
          </Button>
        )}
      </div>
      {next?.reason === "recomputed" && note && (
        <p className="text-xs text-muted-foreground">{note}</p>
      )}
      {!expiryTouched && (
        <p className="text-xs text-muted-foreground">
          Change the date to set it by hand.
        </p>
      )}
    </div>
  );
}
