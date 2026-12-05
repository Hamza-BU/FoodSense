"use client";

import { useRouter } from "next/navigation";
import { ChevronDown, Info, Loader2, TriangleAlert } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { UNIT_LABELS } from "@/components/item-form";
import { LOCATION_META } from "@/components/storage-locations";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { ITEM_UNITS, type ItemUnit } from "@/db/constants";
import { useToday } from "@/hooks/use-today";
import { adjustmentNote, resolveHouseholdDays, type HouseholdShelfLife } from "@/lib/adaptive-expiry";
import { formatCalendarDate, predictExpiryDate, type CalendarDate } from "@/lib/expiry";
import { daysUntilExpiry, expiryBadgeLabel, relativeDays } from "@/lib/expiry-status";
import {
  addCheckedByDefault,
  confirmLabel,
  showsLittle,
  type FridgeScanView,
} from "@/lib/fridge-scan";
import { confirmFridgeScan, undoFridgeScan } from "@/lib/fridge-scan-actions";
import type { CategoryOption } from "@/lib/inventory";
import { parseQuantityInput } from "@/lib/receipt-review";
import { cn } from "@/lib/utils";

// The review screen for a fridge scan:
//   1. New items to add: checked when the AI was confident, each editable.
//   2. Didn't see these: NEVER pre-selected (a photo shows only part of a
//      shelf); each ticked one is "Used it" (default) or "Threw it out".
//   3. Already tracked: collapsed, read-only.
// Nothing changes until "Add 3 · Remove 1"; the server recomputes every
// expiry and re-checks every removal (confirmFridgeScan).

type AddDraft = {
  id: string;
  included: boolean;
  name: string;
  categorySlug: string;
  quantity: string;
  unit: ItemUnit;
  notSure: boolean;
};

type RemoveDraft = {
  id: string;
  itemId: string;
  version: number;
  name: string;
  expiryDate: CalendarDate;
  checked: boolean;
  how: "used" | "wasted";
};

function addErrors(draft: AddDraft): string[] {
  const errors: string[] = [];
  if (!draft.name.trim()) errors.push("Enter a name.");
  if (!draft.categorySlug) errors.push("Choose a category.");
  if (parseQuantityInput(draft.quantity) === null) errors.push("Enter an amount more than 0.");
  return errors;
}

export function FridgeReview({
  view,
  categories,
  shelfLife,
  onConfirmed,
  onRefresh,
  onDiscard,
  discarding,
}: {
  view: FridgeScanView;
  categories: CategoryOption[];
  shelfLife: HouseholdShelfLife;
  onConfirmed: () => void;
  onRefresh: () => void;
  onDiscard: () => void;
  discarding: boolean;
}) {
  const router = useRouter();
  const today = useToday();
  const known = new Set(categories.map((c) => c.slug));
  const [adds, setAdds] = useState<AddDraft[]>(() =>
    view.add.map((a) => ({
      id: a.id,
      included: addCheckedByDefault(a.confidence),
      name: a.name,
      categorySlug: a.categorySlug && known.has(a.categorySlug) ? a.categorySlug : "",
      quantity: String(a.quantity ?? 1),
      unit: a.unit ?? "item",
      notSure: !addCheckedByDefault(a.confidence),
    })),
  );
  const [removes, setRemoves] = useState<RemoveDraft[]>(() =>
    view.remove.map((r) => ({ ...r, checked: false, how: "used" as const })),
  );
  const [showKept, setShowKept] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();

  const location = LOCATION_META[view.location];
  const chosenAdds = adds.filter((a) => a.included);
  const chosenRemoves = removes.filter((r) => r.checked);
  const nothing = chosenAdds.length + chosenRemoves.length === 0;
  const little = showsLittle({ seen: view.keep.length, tracked: view.trackedCount });

  const updateAdd = (id: string, change: Partial<AddDraft>) =>
    setAdds((list) => list.map((a) => (a.id === id ? { ...a, ...change } : a)));
  const updateRemove = (id: string, change: Partial<RemoveDraft>) =>
    setRemoves((list) => list.map((r) => (r.id === id ? { ...r, ...change } : r)));

  function submit() {
    setFormError(null);
    if (!today) return;
    const invalid = chosenAdds.find((a) => addErrors(a).length > 0);
    if (invalid) {
      setShowErrors(true);
      document.getElementById(`add-${invalid.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    startSaving(async () => {
      try {
        const result = await confirmFridgeScan({
          scanId: view.id,
          today,
          adds: chosenAdds.map((a) => ({
            detectionId: a.id,
            name: a.name.trim(),
            categorySlug: a.categorySlug,
            quantity: parseQuantityInput(a.quantity)!,
            unit: a.unit,
          })),
          removes: chosenRemoves.map((r) => ({
            detectionId: r.id,
            itemId: r.itemId,
            version: r.version,
            how: r.how,
          })),
        });
        if (result.ok) {
          const undo = result.undo;
          toast.success(result.message, {
            duration: 8000,
            action: undo
              ? {
                  label: "Undo",
                  onClick: () => {
                    void undoFridgeScan(undo).then((undone) => {
                      if (undone.ok) {
                        toast.success(undone.message, {
                          action: {
                            label: "Review again",
                            onClick: () => router.push(`/add/fridge/${view.id}`),
                          },
                        });
                        router.refresh();
                      } else {
                        toast.error(undone.error);
                      }
                    });
                  },
                }
              : undefined,
          });
          onConfirmed();
          router.push("/inventory");
        } else if (result.alreadyConfirmed) {
          toast(result.error);
          onRefresh();
        } else {
          setFormError(result.error);
        }
      } catch (error) {
        console.error("confirmFridgeScan failed", error);
        setFormError("Couldn't save that. Check your connection and try again.");
      }
    });
  }

  return (
    <div className="space-y-5 pb-28">
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <location.icon className="size-4" aria-hidden="true" />
        {location.label} · nothing changes until you confirm
      </p>

      {/* 1. New items */}
      <section aria-labelledby="add-heading" className="space-y-2">
        <h2 id="add-heading" className="text-sm font-semibold text-muted-foreground">
          New items to add ({adds.length})
        </h2>
        {adds.length === 0 ? (
          <p className="rounded-xl border p-4 text-sm text-muted-foreground">
            Everything we saw is already in your inventory.
          </p>
        ) : (
          <ul className="space-y-2">
            {adds.map((draft) => (
              <AddRow
                key={draft.id}
                draft={draft}
                categories={categories}
                shelfLife={shelfLife}
                location={view.location}
                today={today}
                errors={showErrors && draft.included ? addErrors(draft) : []}
                update={updateAdd}
              />
            ))}
          </ul>
        )}
      </section>

      {/* 2. Didn't see these */}
      {removes.length > 0 && (
        <section aria-labelledby="remove-heading" className="space-y-2">
          <div>
            <h2 id="remove-heading" className="text-sm font-semibold text-muted-foreground">
              Didn&apos;t see these ({removes.length})
            </h2>
            <p className="text-sm text-muted-foreground">
              Still have them? Tick only the ones that are gone.
            </p>
          </div>
          {little && (
            <p
              role="note"
              className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100"
            >
              <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              This photo may not show everything. Only remove items you&apos;re sure are gone.
            </p>
          )}
          <ul className="space-y-2">
            {removes.map((draft) => (
              <RemoveRow key={draft.id} draft={draft} today={today} update={updateRemove} />
            ))}
          </ul>
        </section>
      )}

      {/* 3. Already tracked */}
      {view.keep.length > 0 && (
        <section className="space-y-2">
          <button
            type="button"
            className="flex h-11 w-full items-center justify-between rounded-xl border bg-card px-4 text-sm font-medium"
            aria-expanded={showKept}
            onClick={() => setShowKept((v) => !v)}
          >
            Already tracked ({view.keep.length})
            <ChevronDown className={cn("size-4 transition-transform", showKept && "rotate-180")} aria-hidden="true" />
          </button>
          {showKept && (
            <ul className="divide-y rounded-xl border px-4">
              {view.keep.map((k) => (
                <li key={k.id} className="py-2.5 text-sm">
                  {k.name}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <Button variant="ghost" className="h-11 w-full text-muted-foreground" onClick={onDiscard} disabled={discarding || saving}>
        Discard this scan
      </Button>

      {/* Sticky above the tab bar */}
      <div className="fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-30 mx-auto max-w-md space-y-2 px-4">
        {formError && (
          <p role="alert" className="rounded-lg border border-destructive/30 bg-background p-2 text-center text-sm text-destructive shadow">
            {formError}
          </p>
        )}
        <Button size="lg" className="h-12 w-full text-base shadow-lg" disabled={saving || nothing || !today} onClick={submit}>
          {saving && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
          {confirmLabel(chosenAdds.length, chosenRemoves.length)}
        </Button>
      </div>
    </div>
  );
}

function AddRow({
  draft,
  categories,
  shelfLife,
  location,
  today,
  errors,
  update,
}: {
  draft: AddDraft;
  categories: CategoryOption[];
  shelfLife: HouseholdShelfLife;
  location: FridgeScanView["location"];
  today: CalendarDate | null;
  errors: string[];
  update: (id: string, change: Partial<AddDraft>) => void;
}) {
  const label = draft.name.trim() || "this item";
  const checkbox = (
    <label className="-m-2 flex size-11 shrink-0 cursor-pointer items-center justify-center">
      <input
        type="checkbox"
        className="size-6 accent-primary"
        checked={draft.included}
        onChange={(e) => update(draft.id, { included: e.target.checked })}
        aria-label={`Add ${label}`}
      />
    </label>
  );
  const notSure = draft.notSure && (
    <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-900 dark:text-amber-100">
      <TriangleAlert className="size-3" aria-hidden="true" />
      Not sure
    </span>
  );

  if (!draft.included) {
    return (
      <li id={`add-${draft.id}`} className="flex items-center gap-3 rounded-xl border bg-muted/40 px-3 py-2">
        {checkbox}
        <p className="min-w-0 flex-1 truncate text-sm text-muted-foreground">{label}</p>
        {notSure}
      </li>
    );
  }

  const category = categories.find((c) => c.slug === draft.categorySlug);
  const resolved = category
    ? resolveHouseholdDays({ categorySlug: category.slug, location, shelfLife })
    : null;
  const expiry = resolved && today ? predictExpiryDate({ purchaseDate: today, days: resolved.days }).expiryDate : null;

  return (
    <li id={`add-${draft.id}`} className="space-y-2.5 rounded-xl border bg-card p-3">
      <div className="flex items-center gap-3">
        {checkbox}
        <Input
          aria-label="Name"
          placeholder="What is it?"
          value={draft.name}
          maxLength={100}
          onChange={(e) => update(draft.id, { name: e.target.value })}
          aria-invalid={errors.length > 0 && !draft.name.trim() ? true : undefined}
          className="h-11 flex-1 text-base font-medium"
        />
        {notSure}
      </div>
      <div className="grid grid-cols-[1fr_4.5rem_5.5rem] gap-2 [&_[data-slot=native-select]]:h-11 [&_[data-slot=native-select]]:text-base">
        <NativeSelect
          aria-label="Category"
          value={draft.categorySlug}
          aria-invalid={errors.length > 0 && !draft.categorySlug ? true : undefined}
          onChange={(e) => update(draft.id, { categorySlug: e.target.value })}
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
          onChange={(e) => update(draft.id, { quantity: e.target.value })}
          className="h-11 text-center text-base tabular-nums"
        />
        <NativeSelect aria-label="Unit" value={draft.unit} onChange={(e) => update(draft.id, { unit: e.target.value as ItemUnit })}>
          {ITEM_UNITS.map((u) => (
            <NativeSelectOption key={u} value={u}>
              {UNIT_LABELS[u]}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </div>
      {expiry && today ? (
        <div className="text-sm text-muted-foreground">
          <p>
            Expires{" "}
            <strong className="font-medium text-foreground">
              {formatCalendarDate(expiry, { weekday: "short", day: "numeric", month: "short" })}
            </strong>{" "}
            · {relativeDays(daysUntilExpiry(expiry, today))}
          </p>
          {category && resolved?.adjustment && (
            <p className="mt-0.5 flex gap-1 text-xs">
              <Info className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
              {adjustmentNote({
                categoryName: category.name,
                location,
                days: resolved.adjustment.days,
                baseDays: resolved.adjustment.baseDays,
              })}
            </p>
          )}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Choose a category to see when it expires.</p>
      )}
      {errors.length > 0 && <p className="text-sm text-destructive">{errors.join(" ")}</p>}
    </li>
  );
}

function RemoveRow({
  draft,
  today,
  update,
}: {
  draft: RemoveDraft;
  today: CalendarDate | null;
  update: (id: string, change: Partial<RemoveDraft>) => void;
}) {
  return (
    <li className={cn("space-y-2 rounded-xl border p-3", draft.checked ? "bg-card" : "bg-muted/40")}>
      <div className="flex items-center gap-3">
        <label className="-m-2 flex size-11 shrink-0 cursor-pointer items-center justify-center">
          <input
            type="checkbox"
            className="size-6 accent-primary"
            checked={draft.checked}
            onChange={(e) => update(draft.id, { checked: e.target.checked })}
            aria-label={`Remove ${draft.name}`}
          />
        </label>
        <div className="min-w-0 flex-1">
          <p className={cn("truncate text-sm", draft.checked ? "font-medium" : "text-muted-foreground")}>{draft.name}</p>
          {today && <p className="text-xs text-muted-foreground">{expiryBadgeLabel(draft.expiryDate, today)}</p>}
        </div>
      </div>
      {draft.checked && (
        <div role="radiogroup" aria-label={`What happened to ${draft.name}?`} className="grid grid-cols-2 gap-2">
          {(
            [
              ["used", "Used it"],
              ["wasted", "Threw it out"],
            ] as const
          ).map(([value, text]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={draft.how === value}
              onClick={() => update(draft.id, { how: value })}
              className={cn(
                "h-11 rounded-lg border text-sm font-medium transition-colors",
                draft.how === value ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-muted",
              )}
            >
              {text}
            </button>
          ))}
        </div>
      )}
    </li>
  );
}
