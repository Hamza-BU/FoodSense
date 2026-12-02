import type { Metadata } from "next";
import Link from "next/link";
import { Clock, CloudOff, Refrigerator } from "lucide-react";
import { Suspense } from "react";

import { Button } from "@/components/ui/button";
import { requireActiveHousehold } from "@/lib/household";
import { getActiveItems } from "@/lib/inventory";
import { getSuggestions, recipeProblemMessage, userToday } from "@/lib/recipes/recipes-server";
import { readyTime, shortItemName, urgentLine, usageLine } from "@/lib/recipes/recipe-text";
import type { ScoredRecipe, UsableItem } from "@/lib/recipes/score";
import type { RecipeSummary } from "@/lib/recipes/types";

import { DaysBadge, RecipeImage, SpoonacularAttribution } from "./recipe-parts";
import { RefreshRecipesButton } from "./refresh-button";

export const metadata: Metadata = { title: "Recipes · FoodSense" };

export default function RecipesPage() {
  return (
    <div className="space-y-4 pb-24">
      <h1 className="text-2xl font-bold tracking-tight">Recipes</h1>
      <Suspense fallback={<RecipesSkeleton />}>
        <RecipesLoader />
      </Suspense>
    </div>
  );
}

async function RecipesLoader() {
  // Membership is verified inside requireActiveHousehold(); only this
  // household's items are used.
  const household = await requireActiveHousehold();
  const [items, day] = await Promise.all([
    getActiveItems(household.id),
    userToday(household.userId),
  ]);

  if (items.length === 0) return <NoItems />;

  const suggestions = await getSuggestions(items, day);
  // Everything left is already expired: nothing to cook with.
  if (suggestions.status === "no_items") return <NoItems expired />;

  const urgent = suggestions.urgent;
  return (
    <div className="space-y-5">
      {urgent.length > 0 && <UseTheseFirst urgent={urgent} />}

      <div className="flex items-center justify-between gap-3">
        <h2 className="font-semibold">{urgent.length > 0 ? "Use it up" : "Ideas for what you have"}</h2>
        <RefreshRecipesButton householdId={household.id} />
      </div>

      {suggestions.status === "error" ? (
        <Problem message={recipeProblemMessage(suggestions.problem)} />
      ) : (
        <>
          {suggestions.stale && (
            <p className="rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">
              Showing earlier suggestions: new ones couldn&apos;t be loaded right now.
            </p>
          )}
          {suggestions.ranked.length === 0 ? (
            <Problem message="We couldn't find recipes for what you have right now. Try Refresh later." />
          ) : (
            <ul className="space-y-3">
              {suggestions.ranked.map((recipe) => (
                <li key={recipe.id}>
                  <RecipeCard recipe={recipe} readyMinutes={suggestions.readyMinutes[recipe.id]} />
                </li>
              ))}
            </ul>
          )}
          <SpoonacularAttribution />
        </>
      )}
    </div>
  );
}

function UseTheseFirst({ urgent }: { urgent: UsableItem[] }) {
  return (
    <section aria-labelledby="use-first" className="space-y-2">
      <h2 id="use-first" className="text-sm font-semibold text-muted-foreground">
        Use these first
      </h2>
      <ul className="flex flex-wrap gap-2">
        {urgent.map((item) => (
          <li
            key={item.id}
            className="flex items-center gap-1.5 rounded-full border bg-card py-1 pr-1 pl-3 text-sm"
          >
            <span className="max-w-40 truncate">{shortItemName(item.name)}</span>
            <DaysBadge daysLeft={item.daysLeft} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function RecipeCard({
  recipe,
  readyMinutes,
}: {
  recipe: ScoredRecipe<RecipeSummary>;
  readyMinutes: number | undefined;
}) {
  const urgent = urgentLine(recipe.matched);
  return (
    <Link
      href={`/recipes/${recipe.id}`}
      className="flex gap-3 rounded-xl border bg-card p-3 transition-colors hover:bg-muted/50"
    >
      <RecipeImage src={recipe.image} size={88} className="shrink-0 rounded-lg" />
      <div className="min-w-0 flex-1 space-y-1">
        <p className="line-clamp-2 font-semibold leading-snug">{recipe.title}</p>
        {urgent && <p className="text-sm text-amber-800 dark:text-amber-300">{urgent}</p>}
        <p className="text-sm text-muted-foreground">
          {usageLine(recipe.matched.length, recipe.missing.length)}
        </p>
        {readyMinutes && (
          <p className="flex items-center gap-1 text-xs text-muted-foreground">
            <Clock className="size-3" aria-hidden="true" />
            {readyTime(readyMinutes)}
          </p>
        )}
      </div>
    </Link>
  );
}

function NoItems({ expired = false }: { expired?: boolean }) {
  return (
    <div className="flex flex-col items-center rounded-xl border px-6 py-10 text-center">
      <Refrigerator className="size-8 text-muted-foreground" aria-hidden="true" />
      <p className="mt-3 text-lg font-semibold">Add some food first</p>
      <p className="mt-1 text-sm text-muted-foreground">
        {expired
          ? "Everything in your inventory has expired. Add what you've bought and we'll suggest recipes that use it."
          : "We suggest recipes that use what you have, starting with what expires soonest."}
      </p>
      <Button size="lg" className="mt-5 h-12 text-base" nativeButton={false} render={<Link href="/add" />}>
        Add food
      </Button>
    </div>
  );
}

function Problem({ message }: { message: string }) {
  return (
    <div className="flex flex-col items-center rounded-xl border px-6 py-10 text-center" role="status">
      <CloudOff className="size-8 text-muted-foreground" aria-hidden="true" />
      <p className="mt-3 text-sm text-muted-foreground">{message}</p>
    </div>
  );
}

function RecipesSkeleton() {
  return (
    <div className="space-y-3" aria-hidden="true">
      <div className="flex gap-2">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-8 w-28 animate-pulse rounded-full bg-muted" />
        ))}
      </div>
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="flex gap-3 rounded-xl border p-3">
          <div className="size-[88px] animate-pulse rounded-lg bg-muted" />
          <div className="flex-1 space-y-2">
            <div className="h-4 w-3/4 animate-pulse rounded bg-muted" />
            <div className="h-3 w-full animate-pulse rounded bg-muted" />
            <div className="h-3 w-1/2 animate-pulse rounded bg-muted" />
          </div>
        </div>
      ))}
    </div>
  );
}
