import type { Metadata } from "next";
import Link from "next/link";
import { Clock, CloudOff, Loader2, Refrigerator, Sparkles } from "lucide-react";
import { Suspense } from "react";

import { Button } from "@/components/ui/button";
import type { CalendarDate } from "@/lib/expiry";
import { requireActiveHousehold } from "@/lib/household";
import { getActiveItems, type InventoryListItem } from "@/lib/inventory";
import { aiFallbackReason, aiRecipesLeft } from "@/lib/recipes/ai-fallback";
import {
  aiProblemMessage,
  countOnDemandToday,
  generateRecipe,
  getRecentAiRecipes,
} from "@/lib/recipes/ai-recipe";
import { rankAll, type RankedEntry } from "@/lib/recipes/combine";
import { getSuggestions, recipeProblemMessage } from "@/lib/recipes/recipes-server";
import { userToday } from "@/lib/user-time";
import { readyTime, shortItemName, urgentLine, usageLine } from "@/lib/recipes/recipe-text";
import { meetsAcceptanceRule, urgentItems, usableItems, type UsableItem } from "@/lib/recipes/score";
import type { RecipeSummary } from "@/lib/recipes/types";

import { CreateAiRecipeButton } from "./create-ai-recipe-button";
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
  // household's items and AI recipes are used.
  const household = await requireActiveHousehold();
  const [items, day, recentAi, onDemandToday] = await Promise.all([
    getActiveItems(household.id),
    userToday(household.userId),
    getRecentAiRecipes(household.id),
    countOnDemandToday(household.id),
  ]);

  if (items.length === 0) return <NoItems />;
  const usable = usableItems(items, day);
  // Everything left has expired: nothing to cook with.
  if (usable.length === 0) return <NoItems expired />;

  const suggestions = await getSuggestions(items, day);
  const spoonacular: RecipeSummary[] =
    suggestions.status === "ok"
      ? suggestions.ranked.map(({ id, title, image, ingredients }) => ({ id, title, image, ingredients }))
      : [];
  const readyMinutes = suggestions.status === "ok" ? suggestions.readyMinutes : {};
  const spoonacularProblem =
    suggestions.status === "error" ? recipeProblemMessage(suggestions.problem) : null;

  const combined = rankAll(spoonacular, recentAi, items, day, readyMinutes);
  const fallback = aiFallbackReason({
    usableItems: usable.length,
    spoonacular: suggestions.status === "ok" ? "ok" : "failed",
    candidates: combined.ranked.length,
    ruleApplies: combined.ruleApplies,
    bestMeetsRule: meetsAcceptanceRule(combined),
  });

  const urgent = urgentItems(items, day);
  const shared = {
    stale: suggestions.status === "ok" && suggestions.stale,
    spoonacularProblem,
    hasSpoonacular: spoonacular.length > 0,
  };

  return (
    <div className="space-y-5">
      {urgent.length > 0 && <UseTheseFirst urgent={urgent} />}

      <CreateAiRecipeButton householdId={household.id} left={aiRecipesLeft(onDemandToday)} />

      <div className="flex items-center justify-between gap-3">
        <h2 className="font-semibold">{urgent.length > 0 ? "Use it up" : "Ideas for what you have"}</h2>
        <RefreshRecipesButton householdId={household.id} />
      </div>

      {fallback ? (
        // Show the list at once; the AI recipe streams in and is ranked with it.
        <Suspense fallback={<RecipeResults ranked={combined.ranked} {...shared} aiLoading />}>
          <WithAiRecipe
            items={items}
            day={day}
            householdId={household.id}
            userId={household.userId}
            spoonacular={spoonacular}
            recentAi={recentAi}
            readyMinutes={readyMinutes}
            shared={shared}
          />
        </Suspense>
      ) : (
        <RecipeResults ranked={combined.ranked} {...shared} />
      )}
    </div>
  );
}

type Shared = { stale: boolean; spoonacularProblem: string | null; hasSpoonacular: boolean };

/**
 * The automatic fallback: one AI recipe (reused for 24 hours for the same
 * items), ranked with the others. If the AI fails, the other results stay,
 * with a short note.
 */
async function WithAiRecipe({
  items,
  day,
  householdId,
  userId,
  spoonacular,
  recentAi,
  readyMinutes,
  shared,
}: {
  items: InventoryListItem[];
  day: CalendarDate;
  householdId: string;
  userId: string;
  spoonacular: RecipeSummary[];
  recentAi: Awaited<ReturnType<typeof getRecentAiRecipes>>;
  readyMinutes: Record<number, number>;
  shared: Shared;
}) {
  const result = await generateRecipe(items, { householdId, userId, day });
  if (result.status !== "ok") {
    const ranked = rankAll(spoonacular, recentAi, items, day, readyMinutes).ranked;
    return <RecipeResults ranked={ranked} {...shared} aiNote={aiProblemMessage(result.problem)} />;
  }
  const ai = [result.row, ...recentAi.filter((r) => r.id !== result.row.id)];
  const ranked = rankAll(spoonacular, ai, items, day, readyMinutes).ranked;
  return <RecipeResults ranked={ranked} {...shared} />;
}

function RecipeResults({
  ranked,
  stale,
  spoonacularProblem,
  hasSpoonacular,
  aiLoading = false,
  aiNote,
}: Shared & { ranked: RankedEntry[]; aiLoading?: boolean; aiNote?: string }) {
  return (
    <div className="space-y-3">
      {spoonacularProblem && <Note>{spoonacularProblem}</Note>}
      {stale && <Note>Showing earlier suggestions: new ones couldn&apos;t be loaded right now.</Note>}
      {aiNote && <Note>{aiNote}</Note>}

      {aiLoading && (
        <div
          className="flex items-center gap-3 rounded-xl border border-dashed bg-card p-4 text-sm text-muted-foreground"
          role="status"
        >
          <Loader2 className="size-4 animate-spin text-primary" aria-hidden="true" />
          Creating a recipe from your expiring food…
        </div>
      )}

      {ranked.length === 0 && !aiLoading ? (
        <Problem message="We couldn't find recipes for what you have right now. Try again later." />
      ) : (
        <ul className="space-y-3">
          {ranked.map((recipe) => (
            <li key={`${recipe.kind}-${recipe.id}`}>
              <RecipeCard recipe={recipe} />
            </li>
          ))}
        </ul>
      )}

      {hasSpoonacular && <SpoonacularAttribution />}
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

function RecipeCard({ recipe }: { recipe: RankedEntry }) {
  const urgent = urgentLine(recipe.matched);
  return (
    <Link
      href={recipe.href}
      className="flex gap-3 rounded-xl border bg-card p-3 transition-colors hover:bg-muted/50"
    >
      <RecipeImage src={recipe.image} size={88} className="shrink-0 rounded-lg" />
      <div className="min-w-0 flex-1 space-y-1">
        {recipe.kind === "ai" && (
          <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
            <Sparkles className="size-3" aria-hidden="true" />
            AI recipe
          </span>
        )}
        <p className="line-clamp-2 font-semibold leading-snug">{recipe.title}</p>
        {urgent && <p className="text-sm text-amber-800 dark:text-amber-300">{urgent}</p>}
        <p className="text-sm text-muted-foreground">
          {usageLine(recipe.matched.length, recipe.missing.length)}
        </p>
        {recipe.readyMinutes && (
          <p className="flex items-center gap-1 text-xs text-muted-foreground">
            <Clock className="size-3" aria-hidden="true" />
            {readyTime(recipe.readyMinutes)}
          </p>
        )}
      </div>
    </Link>
  );
}

function Note({ children }: { children: React.ReactNode }) {
  return <p className="rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">{children}</p>;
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
