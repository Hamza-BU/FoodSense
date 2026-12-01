"use client";

import { Bell, Check, ChevronDown, Home, Loader2, Plus, Settings } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import type { HouseholdRole } from "@/db/schema";
import { switchHousehold } from "@/lib/household-actions";
import { cn } from "@/lib/utils";

import { InstallAppButton } from "./install-app";
import { LogOutButton } from "./log-out-button";

type Props = {
  activeId: string;
  activeName: string;
  households: { id: string; name: string; role: HouseholdRole }[];
  displayName: string;
  email: string | null;
};

// Header button showing the active household; opens a bottom sheet to switch
// households, jump to settings/onboarding, or log out.
export function HouseholdSwitcher({
  activeId,
  activeName,
  households,
  displayName,
  email,
}: Props) {
  const [open, setOpen] = useState(false);
  const [switchingTo, setSwitchingTo] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleSwitch(id: string) {
    if (id === activeId) {
      setOpen(false);
      return;
    }
    setSwitchingTo(id);
    startTransition(async () => {
      const result = await switchHousehold(id);
      if (result.error) {
        toast.error(result.error);
      } else {
        setOpen(false);
      }
      setSwitchingTo(null);
    });
  }

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger
        render={
          <Button
            variant="ghost"
            className="-ml-2 h-9 min-w-0 gap-1 px-2 text-base font-semibold"
            aria-label={`Current household: ${activeName}. Switch household`}
          />
        }
      >
        <span className="truncate">{activeName}</span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </SheetTrigger>

      <SheetContent
        side="bottom"
        className="mx-auto max-h-[85dvh] max-w-md overflow-y-auto rounded-t-xl pb-[calc(1rem+env(safe-area-inset-bottom))]"
      >
        <SheetHeader>
          <SheetTitle>Your households</SheetTitle>
          <SheetDescription>
            Signed in as {displayName}
            {email ? ` (${email})` : ""}
          </SheetDescription>
        </SheetHeader>

        <ul className="space-y-1 px-2" aria-label="Households">
          {households.map((h) => {
            const isActive = h.id === activeId;
            const isSwitching = isPending && switchingTo === h.id;
            return (
              <li key={h.id}>
                <button
                  type="button"
                  onClick={() => handleSwitch(h.id)}
                  disabled={isPending}
                  aria-current={isActive ? "true" : undefined}
                  className={cn(
                    "flex min-h-12 w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors hover:bg-muted disabled:opacity-60",
                    isActive && "bg-primary/10 hover:bg-primary/15",
                  )}
                >
                  <Home className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{h.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      {h.role === "owner" ? "Owner" : "Member"}
                    </span>
                  </span>
                  {isSwitching ? (
                    <Loader2 className="size-4 animate-spin" aria-label="Switching" />
                  ) : isActive ? (
                    <span className="flex items-center gap-1 text-xs font-medium text-primary">
                      <Check className="size-4" aria-hidden="true" />
                      Active
                    </span>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>

        <div className="space-y-1 border-t px-2 pt-2">
          <Link
            href="/household"
            onClick={() => setOpen(false)}
            className="flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium hover:bg-muted"
          >
            <Settings className="size-4 text-muted-foreground" aria-hidden="true" />
            Household settings
          </Link>
          <Link
            href="/settings"
            onClick={() => setOpen(false)}
            className="flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium hover:bg-muted"
          >
            <Bell className="size-4 text-muted-foreground" aria-hidden="true" />
            Settings and alerts
          </Link>
          <Link
            href="/onboarding"
            onClick={() => setOpen(false)}
            className="flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium hover:bg-muted"
          >
            <Plus className="size-4 text-muted-foreground" aria-hidden="true" />
            Create or join another household
          </Link>
        </div>

        {/* Renders nothing when installed or not installable. */}
        <div className="px-4 empty:hidden">
          <InstallAppButton />
        </div>

        <div className="border-t px-4 pt-3">
          <LogOutButton />
        </div>
      </SheetContent>
    </Sheet>
  );
}
