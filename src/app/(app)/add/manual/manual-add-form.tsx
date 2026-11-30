"use client";

import Link from "next/link";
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
import type { StorageLocation } from "@/db/schema";
import { useToday } from "@/hooks/use-today";
import {
  formatCalendarDate,
  isCalendarDate,
  predictExpiryDate,
  resolveShelfLifeDays,
  type CalendarDate,
  type ShelfLifeResolution,
} from "@/lib/expiry";
import { daysUntilExpiry, relativeDays } from "@/lib/expiry-status";
import type { CategoryOption, ShelfLifeTable } from "@/lib/inventory";
import { addInventoryItem, type AddItemState } from "@/lib/inventory-actions";
import { cn } from "@/lib/utils";

const UNIT_LABELS: Record<ItemUnit, string> = {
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

const INITIAL_STATE: AddItemState = { status: "idle" };

export function ManualAddForm({
  householdId,
  categories,
  shelfLife,
  members,
}: {
  householdId: string;
  categories: CategoryOption[];
  shelfLife: ShelfLifeTable;
  members: { id: string; name: string }[];
}) {
  const [state, formAction, pending] = useActionState(addInventoryItem, INITIAL_STATE);
  const today = useToday();

  const [name, setName] = useState("");
  const [categorySlug, setCategorySlug] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [unit, setUnit] = useState<ItemUnit>("item");
  const [location, setLocation] = useState<StorageLocation>("fridge");
  // Once the user picks a location, choosing a category no longer changes it.
  const [locationChosen, setLocationChosen] = useState(false);
  // null = today on this device (only known after hydration).
  const [purchaseDate, setPurchaseDate] = useState<CalendarDate | null>(null);
  const [usePrinted, setUsePrinted] = useState(false);
  const [printedDate, setPrintedDate] = useState("");
  const [ownerId, setOwnerId] = useState("");
  const [price, setPrice] = useState("");
  // The success panel shows for the latest added item until dismissed.
  const [dismissedItemId, setDismissedItemId] = useState<string | null>(null);

  useEffect(() => {
    if (state.status === "success") toast.success(`Added ${state.itemName}`);
  }, [state]);

  const errors = state.status === "error" ? state.fieldErrors : {};
  const effectivePurchaseDate = purchaseDate ?? today;
  const category = categories.find((c) => c.slug === categorySlug);
  // Same function the server uses to compute the saved expiry.
  const shelfLifeDays = category
    ? resolveShelfLifeDays({
        categorySlug: category.slug,
        location,
        rules: shelfLife[category.slug],
      })
    : null;

  if (state.status === "success" && state.itemId !== dismissedItemId) {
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
          <Button size="lg" className="h-11 text-base" onClick={addAnother}>
            Add another
          </Button>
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
      <input type="hidden" name="householdId" value={householdId} />
      <input type="hidden" name="location" value={location} />
      <input type="hidden" name="usePrinted" value={String(usePrinted)} />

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
          className="w-full"
          value={categorySlug}
          onChange={(e) => {
            const slug = e.target.value;
            setCategorySlug(slug);
            const next = categories.find((c) => c.slug === slug);
            if (next && !locationChosen) setLocation(next.defaultLocation);
          }}
          {...errorProps(errors.categorySlug, "categorySlug")}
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
        <ToggleGroup
          aria-labelledby="location-label"
          className="grid w-full grid-cols-3 gap-2"
          value={[location]}
          onValueChange={(value: string[]) => {
            // Ignore taps that would deselect the current location.
            const next = value[0] as StorageLocation | undefined;
            if (!next) return;
            setLocation(next);
            setLocationChosen(true);
          }}
        >
          {STORAGE_LOCATIONS.map(({ value, label, icon: Icon }) => (
            <ToggleGroupItem
              key={value}
              value={value}
              variant="outline"
              className="h-16 flex-col gap-1 text-sm aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground aria-pressed:hover:bg-primary/90 aria-pressed:hover:text-primary-foreground"
            >
              <Icon className="size-5" aria-hidden="true" />
              {label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        {category && shelfLifeDays && (
          <LocationWarning
            category={category}
            location={location}
            shelfLifeDays={shelfLifeDays}
            usePrinted={usePrinted}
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

      <SubmitButton pending={pending} label="Add item" pendingLabel="Adding…" />
    </form>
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
function LocationWarning({
  category,
  location,
  shelfLifeDays,
  usePrinted,
  onMove,
}: {
  category: CategoryOption;
  location: StorageLocation;
  shelfLifeDays: ShelfLifeResolution;
  usePrinted: boolean;
  onMove: () => void;
}) {
  const { basis, days } = shelfLifeDays;
  if (basis !== "perishable" && basis !== "shortest") return null;

  const where = `the ${location}`;
  let message =
    basis === "perishable"
      ? `${category.name} shouldn't be kept in ${where}.`
      : `${category.name} isn't usually kept in ${where}.`;
  // A printed date wins over the prediction, so only the location hint applies.
  if (!usePrinted) {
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

/**
 * Live preview of the expiry date. Only a preview: the server recomputes the
 * date from the same rules when the item is saved.
 */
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
  shelfLifeDays: ShelfLifeResolution | null;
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
      const when = formatCalendarDate(expiryDate, {
        weekday: "short",
        day: "numeric",
        month: "short",
        ...(expiryDate.slice(0, 4) !== today.slice(0, 4) ? { year: "numeric" } : {}),
      });
      const verb = expired ? "expired" : "expires";
      line = (
        <>
          {expirySource === "predicted" ? `Predicted: ${verb}` : verb[0].toUpperCase() + verb.slice(1)}{" "}
          <strong>{when}</strong> · {relativeDays(daysLeft)}
        </>
      );
      // (No basis line for "perishable"/"shortest": LocationWarning explains those.)
      if (expirySource === "predicted" && category && shelfLifeDays) {
        const { days } = shelfLifeDays;
        const dayWord = days === 1 ? "day" : "days";
        if (shelfLifeDays.basis === "rule") {
          basis = `${category.name} keeps about ${days} ${dayWord} in the ${location}.`;
        } else if (shelfLifeDays.basis === "fallback") {
          basis = `No shelf-life info for ${category.name}, so using a cautious ${days} ${dayWord}.`;
        }
      }
    }
  }

  return (
    <div aria-live="polite">
      <p className={cn("text-sm", expired && "text-destructive")}>
        {line}
      </p>
      {basis && <p className="mt-1 text-xs text-muted-foreground">{basis}</p>}
    </div>
  );
}
