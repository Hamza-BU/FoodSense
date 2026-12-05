"use client";

import { useRouter } from "next/navigation";
import { Loader2, Sparkles } from "lucide-react";
import { useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { createAiRecipe } from "@/lib/recipes/ai-recipe-actions";

/** "Create a recipe from my expiring food" (a new AI recipe; 5 per household per day). */
export function CreateAiRecipeButton({ householdId, left }: { householdId: string; left: number }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <div className="space-y-1">
      <Button
        size="lg"
        variant="outline"
        className="h-12 w-full gap-2 text-base"
        disabled={pending || left === 0}
        onClick={() =>
          startTransition(async () => {
            try {
              const result = await createAiRecipe({ householdId });
              if (result.ok) router.push(`/recipes/ai/${result.id}`);
              else toast(result.error);
            } catch {
              toast.error("Couldn't create a recipe. Check your connection and try again.");
            }
          })
        }
      >
        {pending ? (
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
        ) : (
          <Sparkles className="size-4" aria-hidden="true" />
        )}
        {pending ? "Creating a recipe…" : "Create a recipe from my expiring food"}
      </Button>
      <p className="text-center text-xs text-muted-foreground">
        {left === 0
          ? "You've used today's AI recipes. More tomorrow."
          : `${left} AI ${left === 1 ? "recipe" : "recipes"} left today`}
      </p>
    </div>
  );
}
