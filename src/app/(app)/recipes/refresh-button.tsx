"use client";

import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { refreshRecipes } from "@/lib/recipes/recipe-actions";
import { cn } from "@/lib/utils";

/** Fetches new suggestions, skipping the cache (once per 10 minutes per household). */
export function RefreshRecipesButton({ householdId }: { householdId: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <Button
      variant="outline"
      size="sm"
      className="h-10 gap-1.5"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          try {
            const result = await refreshRecipes({ householdId });
            if (result.ok) router.refresh();
            else toast(result.error);
          } catch {
            toast.error("Couldn't refresh. Check your connection and try again.");
          }
        })
      }
    >
      <RefreshCw className={cn("size-4", pending && "animate-spin")} aria-hidden="true" />
      Refresh
    </Button>
  );
}
