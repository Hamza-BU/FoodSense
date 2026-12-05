"use client";

import { useRouter } from "next/navigation";
import { CookingPot, Loader2 } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { relativeDays } from "@/lib/expiry-status";
import { markRecipeCooked, undoRecipeCooked } from "@/lib/recipes/cooked-actions";
import type { CookedSelection } from "@/lib/recipes/cooked";
import { cn } from "@/lib/utils";

// "I cooked this": a sheet listing the household items the recipe uses (the
// "You have" list), each checked, "Used all" by default or "Used some" with
// an amount. One server action applies them all (or none), then a toast with
// Undo. The pages refresh because the inventory changed.

/** An item the recipe uses, as the page loaded it. */
export type CookedUse = {
  itemId: string;
  version: number;
  name: string;
  quantity: number;
  unit: string;
  daysLeft: number;
};

type Row = { checked: boolean; mode: "all" | "some"; amount: string };

const AMOUNT_RE = /^\d{1,6}(\.\d{1,3})?$/;

export function CookedButton({ uses }: { uses: CookedUse[] }) {
  const [open, setOpen] = useState(false);
  if (uses.length === 0) return null;
  return (
    <>
      <Button size="lg" className="h-12 w-full gap-2 text-base" onClick={() => setOpen(true)}>
        <CookingPot className="size-5" aria-hidden="true" />I cooked this
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="bottom"
          className="mx-auto max-h-[90dvh] max-w-md overflow-y-auto rounded-t-xl pb-[calc(1rem+env(safe-area-inset-bottom))]"
        >
          {/* Keyed by the items' versions: reopening after a change starts fresh. */}
          {open && (
            <CookedForm
              key={uses.map((u) => `${u.itemId}:${u.version}`).join(",")}
              uses={uses}
              close={() => setOpen(false)}
            />
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}

function CookedForm({ uses, close }: { uses: CookedUse[]; close: () => void }) {
  const router = useRouter();
  const [rows, setRows] = useState<Record<string, Row>>(() =>
    Object.fromEntries(uses.map((u) => [u.itemId, { checked: true, mode: "all", amount: "" }])),
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();

  const update = (itemId: string, change: Partial<Row>) =>
    setRows((current) => ({ ...current, [itemId]: { ...current[itemId], ...change } }));

  const chosen = uses.filter((u) => rows[u.itemId]?.checked);
  const invalid = chosen.find((u) => {
    const row = rows[u.itemId];
    if (row.mode === "all") return false;
    const n = Number(row.amount);
    return !AMOUNT_RE.test(row.amount.trim()) || n <= 0 || n > u.quantity;
  });

  function confirm() {
    setError(null);
    if (invalid) {
      setError(`For ${invalid.name}, enter an amount up to ${invalid.quantity} ${invalid.unit}.`);
      return;
    }
    const selections: CookedSelection[] = chosen.map((u) => {
      const row = rows[u.itemId];
      return row.mode === "all"
        ? { itemId: u.itemId, version: u.version, mode: "all" }
        : { itemId: u.itemId, version: u.version, mode: "some", amount: Number(row.amount) };
    });

    startSaving(async () => {
      try {
        const result = await markRecipeCooked({ selections });
        if (!result.ok) {
          setError(result.error);
          if (result.conflict) router.refresh();
          return;
        }
        close();
        router.refresh();
        toast.success(result.message, {
          duration: 6000,
          action: {
            label: "Undo",
            onClick: () => {
              void undoRecipeCooked(result.undo).then((undone) => {
                if (undone.ok) toast.success(undone.message);
                else toast.error(undone.error);
                router.refresh();
              });
            },
          },
        });
      } catch {
        setError("Couldn't save that. Check your connection and try again.");
      }
    });
  }

  return (
    <div className="space-y-4 px-4">
      <SheetHeader className="px-0">
        <SheetTitle>I cooked this</SheetTitle>
        <SheetDescription>We&apos;ll mark what you used in your inventory.</SheetDescription>
      </SheetHeader>

      <ul className="space-y-2">
        {uses.map((u) => {
          const row = rows[u.itemId];
          return (
            <li key={u.itemId} className={cn("rounded-xl border p-3", !row.checked && "bg-muted/40")}>
              <label className="flex items-center gap-3">
                <input
                  type="checkbox"
                  className="size-6 accent-primary"
                  checked={row.checked}
                  onChange={(e) => update(u.itemId, { checked: e.target.checked })}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{u.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {u.quantity} {u.unit} · expires {relativeDays(u.daysLeft)}
                  </span>
                </span>
              </label>
              {row.checked && (
                <div className="mt-3 space-y-2">
                  <div role="radiogroup" aria-label={`How much ${u.name}`} className="grid grid-cols-2 gap-2">
                    {(["all", "some"] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        role="radio"
                        aria-checked={row.mode === mode}
                        onClick={() => update(u.itemId, { mode })}
                        className={cn(
                          "h-11 rounded-lg border text-sm font-medium",
                          row.mode === mode ? "border-primary bg-primary text-primary-foreground" : "bg-background",
                        )}
                      >
                        {mode === "all" ? "Used all" : "Used some"}
                      </button>
                    ))}
                  </div>
                  {row.mode === "some" && (
                    <div className="flex items-center gap-2">
                      <Input
                        aria-label={`Amount of ${u.name} used`}
                        inputMode="decimal"
                        placeholder={`Up to ${u.quantity}`}
                        value={row.amount}
                        onChange={(e) => update(u.itemId, { amount: e.target.value })}
                        className="h-11 text-base"
                      />
                      <span className="shrink-0 text-sm text-muted-foreground">{u.unit}</span>
                    </div>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      <Button
        size="lg"
        className="h-12 w-full text-base"
        disabled={saving || chosen.length === 0}
        onClick={confirm}
      >
        {saving && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
        {chosen.length === 0
          ? "Choose what you used"
          : `Mark ${chosen.length} ${chosen.length === 1 ? "item" : "items"} as used`}
      </Button>
    </div>
  );
}
