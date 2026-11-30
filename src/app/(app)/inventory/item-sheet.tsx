"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRightLeft,
  CheckCheck,
  Loader2,
  Pencil,
  PieChart,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";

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
import type { InventoryListItem, ShelfLifeTable } from "@/lib/inventory";
import {
  deleteItem,
  moveItem,
  undoItemAction,
  markItemUsed,
  markItemPartlyUsed,
  wasteItem,
  type ItemActionResult,
  type UndoToken,
} from "@/lib/item-actions";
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
 * Bottom sheet with an item's details and actions. Results come back as a
 * toast (with Undo where it applies); the server refreshes /inventory.
 */
export function ItemSheet({
  item,
  open,
  onOpenChange,
  shelfLife,
}: {
  item: InventoryListItem | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  shelfLife: ShelfLifeTable;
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
}: {
  item: InventoryListItem;
  shelfLife: ShelfLifeTable;
  close: () => void;
}) {
  const router = useRouter();
  const today = useToday();
  const [view, setView] = useState<View>("details");
  const [pending, startTransition] = useTransition();
  const ref = { itemId: item.id, version: item.version };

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

  function perform(action: () => Promise<ItemActionResult>) {
    startTransition(async () => {
      const result = await action();
      if (result.ok) {
        close();
        const token = result.undo;
        if (token) {
          toast.success(result.message, {
            duration: 5000,
            action: { label: "Undo", onClick: () => undo(token) },
          });
        } else {
          toast.success(result.message);
        }
      } else {
        toast.error(result.error);
        if (result.conflict) {
          close();
          router.refresh();
        }
      }
    });
  }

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
            pending={pending}
            onUseAll={() => perform(() => markItemUsed(ref))}
            onView={setView}
            onEdit={close}
          />
        )}
        {view === "use-some" && (
          <AmountPanel
            item={item}
            pending={pending}
            label="How much did you use?"
            confirmLabel="Use it"
            onBack={back}
            onConfirm={(amount) => perform(() => markItemPartlyUsed({ ...ref, amount }))}
          />
        )}
        {view === "waste" && (
          <WastePanel
            item={item}
            pending={pending}
            onBack={back}
            onConfirm={(choice) =>
              perform(() =>
                wasteItem(
                  choice === "all"
                    ? { ...ref, mode: "all" }
                    : { ...ref, mode: "some", amount: choice },
                ),
              )
            }
          />
        )}
        {view === "move" && (
          <MovePanel
            item={item}
            today={today}
            shelfLife={shelfLife}
            pending={pending}
            onBack={back}
            onConfirm={(location, todayDate) =>
              perform(() => moveItem({ ...ref, location, today: todayDate }))
            }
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
              pending={pending}
              confirmLabel="Delete"
              destructive
              onBack={back}
              onConfirm={() => perform(() => deleteItem(ref))}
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
  pending,
  onUseAll,
  onView,
  onEdit,
}: {
  item: InventoryListItem;
  today: CalendarDate | null;
  pending: boolean;
  onUseAll: () => void;
  onView: (view: View) => void;
  onEdit: () => void;
}) {
  const location = LOCATION_META[item.location];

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
        </dd>
      </dl>

      <div className="grid grid-cols-2 gap-2">
        <ActionButton
          icon={CheckCheck}
          label="Used it all"
          onClick={onUseAll}
          disabled={pending}
          busy={pending}
          primary
        />
        <ActionButton icon={PieChart} label="Used some" onClick={() => onView("use-some")} disabled={pending} />
        <ActionButton icon={Trash2} label="Wasted" onClick={() => onView("waste")} disabled={pending} />
        <ActionButton icon={ArrowRightLeft} label="Move" onClick={() => onView("move")} disabled={pending} />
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
          disabled={pending}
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
  disabled,
  busy,
  primary,
}: {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  busy?: boolean;
  primary?: boolean;
}) {
  return (
    <Button
      variant={primary ? "default" : "outline"}
      className="h-16 flex-col gap-1 text-base"
      onClick={onClick}
      disabled={disabled}
    >
      {busy ? (
        <Loader2 className="size-5 animate-spin" aria-hidden="true" />
      ) : (
        <Icon className="size-5" aria-hidden="true" />
      )}
      {label}
    </Button>
  );
}

function PanelButtons({
  pending,
  confirmLabel,
  confirmDisabled,
  destructive,
  onBack,
  onConfirm,
}: {
  pending: boolean;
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
        disabled={pending || confirmDisabled}
        aria-busy={pending}
      >
        {pending && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
        {confirmLabel}
      </Button>
      <Button size="lg" variant="ghost" className="h-12 text-base" onClick={onBack} disabled={pending}>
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
  pending,
  label,
  confirmLabel,
  onBack,
  onConfirm,
}: {
  item: InventoryListItem;
  pending: boolean;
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
        pending={pending}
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
  pending,
  onBack,
  onConfirm,
}: {
  item: InventoryListItem;
  pending: boolean;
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
        pending={pending}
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
  pending,
  onBack,
  onConfirm,
}: {
  item: InventoryListItem;
  today: CalendarDate | null;
  shelfLife: ShelfLifeTable;
  pending: boolean;
  onBack: () => void;
  onConfirm: (location: StorageLocation, today: CalendarDate) => void;
}) {
  const [target, setTarget] = useState<StorageLocation | null>(null);

  let preview: React.ReactNode = "Choose where to move it.";
  let note: string | null = null;
  if (target && today) {
    // Same helpers the server uses; the server recomputes on confirm.
    const resolved = resolveShelfLifeDays({
      categorySlug: item.categorySlug,
      location: target,
      rules: shelfLife[item.categorySlug],
    });
    const next = expiryAfterMove({
      from: item.location,
      to: target,
      currentExpiryDate: item.expiryDate,
      currentExpirySource: item.expirySource,
      newLocationDays: resolved.days,
      today,
    });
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
        pending={pending}
        confirmLabel={target ? `Move to ${LOCATION_META[target].label}` : "Move"}
        confirmDisabled={!target || !today}
        onBack={onBack}
        onConfirm={() => target && today && onConfirm(target, today)}
      />
    </div>
  );
}
