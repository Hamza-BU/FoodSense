import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft, Clock, CloudOff, ExternalLink, Users } from "lucide-react";
import { Suspense } from "react";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import { requireActiveHousehold } from "@/lib/household";
import { getActiveItems } from "@/lib/inventory";
import { getDetails, recipeProblemMessage } from "@/lib/recipes/recipes-server";
import { userToday } from "@/lib/user-time";
import { readyTime } from "@/lib/recipes/recipe-text";
import { splitIngredients } from "@/lib/recipes/split";
import type { RecipeDetails } from "@/lib/recipes/types";

import { RecipeImage, SpoonacularAttribution } from "../recipe-parts";
import { CookedForRecipe, RecipeIngredients } from "../recipe-ingredients";

export const metadata: Metadata = { title: "Recipe · FoodSense" };

export default function RecipePage({ params }: PageProps<"/recipes/[id]">) {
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
        <RecipeLoader params={params} />
      </Suspense>
    </div>
  );
}

const recipeId = z.coerce.number<string>().int().positive().max(100_000_000);

async function RecipeLoader({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const parsed = recipeId.safeParse(id);
  if (!parsed.success) notFound();

  // Membership is verified inside requireActiveHousehold(); "You have" uses
  // only this household's items.
  const household = await requireActiveHousehold();
  const [result, items, day] = await Promise.all([
    getDetails(parsed.data),
    getActiveItems(household.id),
    userToday(household.userId),
  ]);

  if (result.status === "not_found") notFound();
  if (result.status === "error") {
    return (
      <div className="flex flex-col items-center rounded-xl border px-6 py-10 text-center" role="status">
        <CloudOff className="size-8 text-muted-foreground" aria-hidden="true" />
        <p className="mt-3 text-sm text-muted-foreground">{recipeProblemMessage(result.problem)}</p>
      </div>
    );
  }

  return <Recipe details={result.details} items={items} day={day} />;
}

function Recipe({
  details,
  items,
  day,
}: {
  details: RecipeDetails;
  items: Awaited<ReturnType<typeof getActiveItems>>;
  day: string;
}) {
  // Same matching as the list (most urgent item per ingredient, each item once).
  const { have, need } = splitIngredients(
    details.ingredients.map((i) => ({ name: i.name, text: i.original })),
    items,
    day,
  );

  return (
    <article className="space-y-5">
      <div className="overflow-hidden rounded-xl border bg-card">
        {details.image && <RecipeImage src={details.image} size={556} wide />}
        <div className="space-y-2 p-4">
          <h1 className="text-xl font-bold leading-snug">{details.title}</h1>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
            {details.readyInMinutes && (
              <span className="flex items-center gap-1">
                <Clock className="size-4" aria-hidden="true" />
                Ready in {readyTime(details.readyInMinutes)}
              </span>
            )}
            {details.servings && (
              <span className="flex items-center gap-1">
                <Users className="size-4" aria-hidden="true" />
                Serves {details.servings}
              </span>
            )}
          </div>
        </div>
      </div>

      <RecipeIngredients have={have} need={need} />

      <section aria-labelledby="steps" className="space-y-2">
        <h2 id="steps" className="font-semibold">
          Instructions
        </h2>
        {details.steps.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            This recipe&apos;s steps are on the original page.
          </p>
        ) : (
          <ol className="space-y-3">
            {details.steps.map((step, index) => (
              <li key={index} className="flex gap-3 text-sm leading-relaxed">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">
                  {index + 1}
                </span>
                <span className="whitespace-pre-line">{step}</span>
              </li>
            ))}
          </ol>
        )}
      </section>

      <div className="space-y-3">
        <CookedForRecipe have={have} />
        {details.sourceUrl && (
          <Button
            size="lg"
            variant="outline"
            className="h-12 w-full gap-2 text-base"
            nativeButton={false}
            render={<a href={details.sourceUrl} target="_blank" rel="noopener noreferrer" />}
          >
            View original recipe
            {details.sourceName && <span className="text-muted-foreground">({details.sourceName})</span>}
            <ExternalLink className="size-4" aria-hidden="true" />
          </Button>
        )}
        {details.creditsText && (
          <p className="text-center text-xs text-muted-foreground">Recipe by {details.creditsText}</p>
        )}
        <SpoonacularAttribution recipeUrl={details.spoonacularUrl} />
      </div>
    </article>
  );
}
