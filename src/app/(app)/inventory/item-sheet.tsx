"use client";

import Link from "next/link";
import {
  ArrowRightLeft,
  CheckCheck,
  Pencil,
  PieChart,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";

import { LocationPicker } from "@/components/item-form";
import { LOCATION_META } from "@/components/storage-locations";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { ExpirySource, StorageLocation } from "@/db/schema";
import { useToday } from "@/hooks/use-today";
import {
  expiryAfterMove,
  formatCalendarDate,
  resolveShelfLifeDays,
  type CalendarDate,
} from "@/lib/expiry";
import { daysUntilExpiry, expiryBadgeLabel, relativeDays } from "@/lib/expiry-status";
import type { InventoryListItem } from "@/lib/inventory";
import { itemAdjustmentNote, type HouseholdShelfLife } from "@/lib/adaptive-expiry";
import type { ItemAction } from "@/lib/inventory-live";
import { isValidAmount } from "@/lib/item-math";
import { cn } from "@/lib/utils";

import { formatQuantity } from "./format";

const SOURCE_LABELS: Record<ExpirySource, string> = {
  predicted: "Predicted",
  printed: "Printed on the pack",
  manual: "Set by hand",
};

type View = "details" | "use-some" | "waste" | "move" | "delete";

function formatDate(date: CalendarDate) {
  return formatCalendarDate(date, { day: "numeric", month: "short", year: "numeric" });
}

/**
 * Bottom sheet with an item's details and actions. `item` is the live item
 * (realtime changes from other members show up here). Choosing an action
 * hands it to `onAction`, which closes the sheet, shows the change at once
 * (optimistic) and reports the result as a toast (with Undo where it applies).
 */
export function ItemSheet({
  item,
  open,
  onOpenChange,
  shelfLife,
  onAction,
}: {
  item: InventoryListItem | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  shelfLife: HouseholdShelfLife;
  onAction: (item: InventoryListItem, action: ItemAction) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        className="mx-auto max-h-[90dvh] max-w-md overflow-y-auto rounded-t-xl pb-[calc(1rem+env(safe-area-inset-bottom))]"
      >
        {item && (
          // Keyed by item so each opening starts on the details view.
          <ItemSheetBody
            key={item.id}
            item={item}
            shelfLife={shelfLife}
            close={() => onOpenChange(false)}
            onAction={(action) => onAction(item, action)}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}

function ItemSheetBody({
  item,
  shelfLife,
  close,
  onAction,
}: {
  item: InventoryListItem;
  shelfLife: HouseholdShelfLife;
  close: () => void;
  onAction: (action: ItemAction) => void;
}) {
  const today = useToday();
  const [view, setView] = useState<View>("details");
  const back = () => setView("details");

  return (
    <>
      <SheetHeader className="pr-12">
        <SheetTitle className="text-lg font-semibold">{item.name}</SheetTitle>
        <SheetDescription>
          {formatQuantity(item.quantity, item.unit)} · {item.categoryName}
        </SheetDescription>
      </SheetHeader>

      <div className="px-4">
        {view === "details" && (
          <Details
            item={item}
            today={today}
            shelfLife={shelfLife}
            onUseAll={() => onAction({ kind: "used" })}
            onView={setView}
            onEdit={close}
          />
        )}
        {view === "use-some" && (
          <AmountPanel
            item={item}
            label="How much did you use?"
            confirmLabel="Use it"
            onBack={back}
            onConfirm={(amount) => onAction({ kind: "partly_used", amount })}
          />
        )}
        {view === "waste" && (
          <WastePanel
            item={item}
            onBack={back}
            onConfirm={(amount) => onAction({ kind: "wasted", amount })}
          />
        )}
        {view === "move" && (
          <MovePanel
            item={item}
            today={today}
            shelfLife={shelfLife}
            onBack={back}
            onConfirm={onAction}
          />
        )}
        {view === "delete" && (
          <div className="space-y-4">
            <p className="text-base font-medium">Delete this item?</p>
            <p className="text-sm text-muted-foreground">
              Use this for mistakes; it won&apos;t count as waste. To log food you threw
              away, use Wasted instead.
            </p>
            <PanelButtons
              confirmLabel="Delete"
              destructive
              onBack={back}
              onConfirm={() => onAction({ kind: "deleted" })}
            />
          </div>
        )}
      </div>
    </>
  );
}

function Details({
  item,
  today,
  shelfLife,
  onUseAll,
  onView,
  onEdit,
}: {
  item: InventoryListItem;
  today: CalendarDate | null;
  shelfLife: HouseholdShelfLife;
  onUseAll: () => void;
  onView: (view: View) => void;
  onEdit: () => void;
}) {
  const location = LOCATION_META[item.location];
  const learned = itemAdjustmentNote({ item, categoryName: item.categoryName, shelfLife });

  return (
    <div className="space-y-5">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        <dt className="text-muted-foreground">Location</dt>
        <dd className="flex items-center gap-1.5">
          <location.icon className="size-4 text-muted-foreground" aria-hidden="true" />
          {location.label}
        </dd>
        <dt className="text-muted-foreground">Whose</dt>
        <dd>{item.ownerName ?? "Shared"}</dd>
        <dt className="text-muted-foreground">Bought</dt>
        <dd>{formatDate(item.purchaseDate)}</dd>
        <dt className="text-muted-foreground">Expires</dt>
        <dd>
          {formatDate(item.expiryDate)}
          {today && (
            <span className="text-muted-foreground">
              {" "}
              · {expiryBadgeLabel(item.expiryDate, today)}
            </span>
          )}
          <span className="block text-xs text-muted-foreground">
            {SOURCE_LABELS[item.expirySource]}
          </span>
          {learned && <span className="mt-1 block text-xs text-muted-foreground">{learned}</span>}
        </dd>
      </dl>

      <div className="grid grid-cols-2 gap-2">
        <ActionButton icon={CheckCheck} label="Used it all" onClick={onUseAll} primary />
        <ActionButton icon={PieChart} label="Used some" onClick={() => onView("use-some")} />
        <ActionButton icon={Trash2} label="Wasted" onClick={() => onView("waste")} />
        <ActionButton icon={ArrowRightLeft} label="Move" onClick={() => onView("move")} />
        <Button
          variant="outline"
          className="col-span-2 h-14 gap-2 text-base"
          nativeButton={false}
          render={<Link href={`/inventory/${item.id}/edit`} onClick={onEdit} />}
        >
          <Pencil className="size-5" aria-hidden="true" />
          Edit
        </Button>
      </div>

      <div className="flex justify-center border-t pt-3">
        <Button
          variant="ghost"
          size="sm"
          className="text-muted-foreground hover:text-destructive"
          onClick={() => onView("delete")}
        >
          Delete item
        </Button>
      </div>
    </div>
  );
}

function ActionButton({
  icon: Icon,
  label,
  onClick,
  primary,
}: {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  primary?: boolean;
}) {
  return (
    <Button
      variant={primary ? "default" : "outline"}
      className="h-16 flex-col gap-1 text-base"
      onClick={onClick}
    >
      <Icon className="size-5" aria-hidden="true" />
      {label}
    </Button>
  );
}

function PanelButtons({
  confirmLabel,
  confirmDisabled,
  destructive,
  onBack,
  onConfirm,
}: {
  confirmLabel: string;
  confirmDisabled?: boolean;
  destructive?: boolean;
  onBack: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <Button
        size="lg"
        variant={destructive ? "destructive" : "default"}
        className="h-12 text-base"
        onClick={onConfirm}
        disabled={confirmDisabled}
      >
        {confirmLabel}
      </Button>
      <Button size="lg" variant="ghost" className="h-12 text-base" onClick={onBack}>
        Back
      </Button>
    </div>
  );
}

/** A number input for part of the item, with the unit shown. */
function AmountInput({
  item,
  value,
  onChange,
  label,
}: {
  item: InventoryListItem;
  value: string;
  onChange: (value: string) => void;
  label: string;
}) {
  const amount = Number(value);
  const invalid = value !== "" && !isValidAmount(amount, item.quantity);
  return (
    <div className="space-y-2">
      <Label htmlFor="amount">{label}</Label>
      <div className="flex items-center gap-2">
        <Input
          id="amount"
          type="number"
          inputMode="decimal"
          min="0"
          max={item.quantity}
          step="any"
          autoFocus
          className="h-12 text-base"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={invalid || undefined}
          aria-describedby="amount-hint"
        />
        <span className="shrink-0 text-base text-muted-foreground">{item.unit}</span>
      </div>
      <p id="amount-hint" className={cn("text-sm text-muted-foreground", invalid && "text-destructive")}>
        {invalid
          ? `Enter an amount more than 0 and up to ${item.quantity}.`
          : `You have ${formatQuantity(item.quantity, item.unit)}.`}
      </p>
    </div>
  );
}

function AmountPanel({
  item,
  label,
  confirmLabel,
  onBack,
  onConfirm,
}: {
  item: InventoryListItem;
  label: string;
  confirmLabel: string;
  onBack: () => void;
  onConfirm: (amount: number) => void;
}) {
  const [value, setValue] = useState("");
  const amount = Number(value);
  const valid = value !== "" && isValidAmount(amount, item.quantity);
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) onConfirm(amount);
      }}
    >
      <AmountInput item={item} value={value} onChange={setValue} label={label} />
      <PanelButtons
        confirmLabel={confirmLabel}
        confirmDisabled={!valid}
        onBack={onBack}
        onConfirm={() => valid && onConfirm(amount)}
      />
    </form>
  );
}

function WastePanel({
  item,
  onBack,
  onConfirm,
}: {
  item: InventoryListItem;
  onBack: () => void;
  /** "all", or the amount wasted. */
  onConfirm: (choice: "all" | number) => void;
}) {
  const [mode, setMode] = useState<"all" | "some">("all");
  const [value, setValue] = useState("");
  const amount = Number(value);
  const valid = mode === "all" || (value !== "" && isValidAmount(amount, item.quantity));

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label id="waste-mode-label">How much was wasted?</Label>
        <ToggleGroup
          aria-labelledby="waste-mode-label"
          className="grid w-full grid-cols-2 gap-2"
          value={[mode]}
          onValueChange={(next: string[]) => {
            const picked = next[0];
            if (picked === "all" || picked === "some") setMode(picked);
          }}
        >
          {(["all", "some"] as const).map((m) => (
            <ToggleGroupItem
              key={m}
              value={m}
              variant="outline"
              className="h-12 text-base aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground aria-pressed:hover:bg-primary/90 aria-pressed:hover:text-primary-foreground"
            >
              {m === "all" ? "All of it" : "Some"}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      {mode === "some" && (
        <AmountInput item={item} value={value} onChange={setValue} label="Amount wasted" />
      )}
      <PanelButtons
        confirmLabel="Log as wasted"
        confirmDisabled={!valid}
        destructive
        onBack={onBack}
        onConfirm={() => valid && onConfirm(mode === "all" ? "all" : amount)}
      />
    </div>
  );
}

function MovePanel({
  item,
  today,
  shelfLife,
  onBack,
  onConfirm,
}: {
  item: InventoryListItem;
  today: CalendarDate | null;
  shelfLife: HouseholdShelfLife;
  onBack: () => void;
  onConfirm: (action: Extract<ItemAction, { kind: "moved" }>) => void;
}) {
  const [target, setTarget] = useState<StorageLocation | null>(null);

  let preview: React.ReactNode = "Choose where to move it.";
  let note: string | null = null;
  let confirm: (() => void) | null = null;
  if (target && today) {
    // Same helpers the server uses; the server recomputes on confirm.
    const resolved = resolveShelfLifeDays({
      categorySlug: item.categorySlug,
      location: target,
      rules: shelfLife.rules[item.categorySlug],
    });
    const next = expiryAfterMove({
      from: item.location,
      to: target,
      currentExpiryDate: item.expiryDate,
      currentExpirySource: item.expirySource,
      newLocationDays: resolved.days,
      today,
    });
    // The preview is also what the list shows until the server's result
    // arrives; the server recomputes the expiry itself.
    confirm = () => onConfirm({ kind: "moved", location: target, today, ...next });
    const when = formatCalendarDate(next.expiryDate, { day: "numeric", month: "short" });
    const rel = relativeDays(daysUntilExpiry(next.expiryDate, today));
    if (next.expiryDate > item.expiryDate) {
      preview = (
        <>
          Freezing extends it to <strong>{when}</strong> · {rel}
        </>
      );
    } else if (next.expiryDate < item.expiryDate) {
      preview = (
        <>
          {item.location === "freezer" ? "Once thawed, use it by " : "This shortens it to "}
          <strong>{when}</strong> · {rel}
        </>
      );
    } else {
      preview = (
        <>
          Expiry stays <strong>{when}</strong> · {rel}
        </>
      );
    }
    if (resolved.basis === "perishable" || resolved.basis === "shortest") {
      note = `${item.categoryName} isn't usually kept in the ${target}.`;
    }
  }

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label id="move-label">
          Move from the {LOCATION_META[item.location].label.toLowerCase()} to…
        </Label>
        <LocationPicker
          labelledBy="move-label"
          value={target}
          onChange={setTarget}
          disabledValue={item.location}
        />
      </div>
      <div className="rounded-lg border bg-muted/40 p-3 text-sm" aria-live="polite">
        <p>{preview}</p>
        {note && <p className="mt-1 text-amber-700 dark:text-amber-400">{note}</p>}
      </div>
      <PanelButtons
        confirmLabel={target ? `Move to ${LOCATION_META[target].label}` : "Move"}
        confirmDisabled={!confirm}
        onBack={onBack}
        onConfirm={() => confirm?.()}
      />
    </div>
  );
}
