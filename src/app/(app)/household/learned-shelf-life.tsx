"use client";

import { Loader2 } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import type { StorageLocation } from "@/db/schema";
import {
  resetAllLearnedShelfLife,
  resetLearnedShelfLife,
  setLearnShelfLife,
  type ShelfLifeActionResult,
} from "@/lib/shelf-life-actions";

// Household settings → "Learned shelf life" (adaptive expiry). Lives here, not
// in /settings, because what's learned belongs to the household (every
// member's adds use it), not to one person.

export type LearnedRow = {
  categorySlug: string;
  categoryName: string;
  location: StorageLocation;
  days: number;
  baseDays: number;
  sampleCount: number;
};

const LOCATION_NAMES: Record<StorageLocation, string> = {
  fridge: "Fridge",
  freezer: "Freezer",
  pantry: "Pantry",
};

function dayCount(days: number) {
  return `${days} ${days === 1 ? "day" : "days"}`;
}

function report(result: ShelfLifeActionResult) {
  if (result.ok) toast.success(result.message);
  else toast.error(result.error);
}

export function LearnedShelfLifeCard({ learn, rows }: { learn: boolean; rows: LearnedRow[] }) {
  const [pending, startTransition] = useTransition();
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const run = (key: string, action: () => Promise<ShelfLifeActionResult>) => {
    setBusyKey(key);
    startTransition(async () => {
      try {
        report(await action());
      } catch {
        toast.error("Couldn't save that. Please try again.");
      } finally {
        setBusyKey(null);
      }
    });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Learned shelf life</CardTitle>
        <CardDescription>
          FoodSense learns how long food really keeps in your kitchen from what you use and throw
          away, and adjusts new expiry dates. Freezer times never change.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <label className="flex min-h-11 items-center justify-between gap-3 text-sm font-medium">
          Learn from my household
          <Switch
            checked={learn}
            disabled={pending}
            onCheckedChange={(checked) => run("learn", () => setLearnShelfLife(checked))}
          />
        </label>

        {!learn ? (
          <p className="text-sm text-muted-foreground">
            New items use the standard (USDA) shelf life.
          </p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nothing adjusted yet. After a few items of the same kind are used up or thrown away,
            the changes show here.
          </p>
        ) : (
          <>
            <ul className="divide-y">
              {rows.map((row) => {
                const key = `${row.categorySlug}|${row.location}`;
                return (
                  <li key={key} className="flex items-center justify-between gap-3 py-3 first:pt-0">
                    <div className="min-w-0">
                      <p className="truncate font-medium">
                        {row.categoryName} · {LOCATION_NAMES[row.location]}
                      </p>
                      <p className="text-sm text-muted-foreground">
                        {dayCount(row.days)} for you · USDA {dayCount(row.baseDays)}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Based on {row.sampleCount} {row.sampleCount === 1 ? "item" : "items"}
                      </p>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-11 shrink-0"
                      disabled={pending}
                      aria-label={`Reset ${row.categoryName} in the ${row.location}`}
                      onClick={() =>
                        run(key, () =>
                          resetLearnedShelfLife({
                            categorySlug: row.categorySlug,
                            location: row.location,
                          }),
                        )
                      }
                    >
                      {busyKey === key && <Loader2 className="animate-spin" aria-hidden="true" />}
                      Reset
                    </Button>
                  </li>
                );
              })}
            </ul>
            <AlertDialog>
              <AlertDialogTrigger
                render={<Button variant="outline" className="h-11 w-full" disabled={pending} />}
              >
                {busyKey === "all" && <Loader2 className="animate-spin" aria-hidden="true" />}
                Reset all
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Reset all learned shelf life?</AlertDialogTitle>
                  <AlertDialogDescription>
                    New items go back to the standard shelf life, and learning starts again from
                    the next items you use or throw away. Dates of food you already have don&apos;t
                    change.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction onClick={() => run("all", () => resetAllLearnedShelfLife())}>
                    Reset all
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </>
        )}
      </CardContent>
    </Card>
  );
}
