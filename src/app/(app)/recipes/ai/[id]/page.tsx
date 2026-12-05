import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft, Clock, Lightbulb, Sparkles, TriangleAlert, Users } from "lucide-react";
import { Suspense } from "react";
import { z } from "zod";

import { requireActiveHousehold } from "@/lib/household";
import { getActiveItems } from "@/lib/inventory";
import { getAiRecipe } from "@/lib/recipes/ai-recipe";
import { isPantryStaple } from "@/lib/recipes/ai-recipe-shape";
import { userToday } from "@/lib/recipes/recipes-server";
import { readyTime } from "@/lib/recipes/recipe-text";
import { splitIngredients } from "@/lib/recipes/split";

import { CookedForRecipe, RecipeIngredients } from "../../recipe-ingredients";

export const metadata: Metadata = { title: "AI recipe · FoodSense" };

export default function AiRecipePage({ params }: PageProps<"/recipes/ai/[id]">) {
  return (
    <div className="space-y-4 pb-24">
      <Link
        href="/recipes"
        className="-ml-1 inline-flex items-center gap-0.5 text-sm text-muted-foreground hover:text-foreground"
      >
        <ChevronLeft className="size-4" aria-hidden="true" />
        Recipes
      </Link>
      {/* params is request data: read it inside the boundary (Cache Components). */}
      <Suspense fallback={<div className="h-80 animate-pulse rounded-xl bg-muted" aria-hidden="true" />}>
        <AiRecipeLoader params={params} />
      </Suspense>
    </div>
  );
}

async function AiRecipeLoader({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();

  // Only this household's AI recipes (the query is scoped by the
  // membership-checked active household), and only its items.
  const household = await requireActiveHousehold();
  const [row, items, day] = await Promise.all([
    getAiRecipe(household.id, id),
    getActiveItems(household.id),
    userToday(household.userId),
  ]);
  if (!row) notFound();
  const recipe = row.recipe;

  const { have, need } = splitIngredients(
    recipe.ingredients.map((i) => ({
      name: i.name,
      text: i.amount ? `${i.amount} ${i.name}` : i.name,
      itemId: i.itemId,
      staple: !i.itemId && isPantryStaple(i.name),
    })),
    items,
    day,
  );

  return (
    <article className="space-y-5">
      <div className="space-y-3 rounded-xl border bg-card p-4">
        <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
          <Sparkles className="size-3" aria-hidden="true" />
          AI recipe
        </span>
        <h1 className="text-xl font-bold leading-snug">{recipe.title}</h1>
        {recipe.description && <p className="text-sm text-muted-foreground">{recipe.description}</p>}
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
          {recipe.readyMinutes && (
            <span className="flex items-center gap-1">
              <Clock className="size-4" aria-hidden="true" />
              Ready in {readyTime(recipe.readyMinutes)}
            </span>
          )}
          {recipe.servings && (
            <span className="flex items-center gap-1">
              <Users className="size-4" aria-hidden="true" />
              Serves {recipe.servings}
            </span>
          )}
        </div>
      </div>

      <p
        role="note"
        className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100"
      >
        <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        Created by AI. Check cooking times and ingredients before you start.
      </p>

      <RecipeIngredients have={have} need={need} />

      <section aria-labelledby="steps" className="space-y-2">
        <h2 id="steps" className="font-semibold">
          Instructions
        </h2>
        <ol className="space-y-3">
          {recipe.steps.map((step, index) => (
            <li key={index} className="flex gap-3 text-sm leading-relaxed">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">
                {index + 1}
              </span>
              <span>{step}</span>
            </li>
          ))}
        </ol>
      </section>

      {recipe.tips && (
        <p className="flex items-start gap-2 rounded-lg bg-muted/50 p-3 text-sm">
          <Lightbulb className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
          {recipe.tips}
        </p>
      )}

      <CookedForRecipe have={have} />
    </article>
  );
}
