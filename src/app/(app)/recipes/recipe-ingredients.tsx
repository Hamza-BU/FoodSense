import type { InventoryListItem } from "@/lib/inventory";
import { shortItemName } from "@/lib/recipes/recipe-text";
import type { SplitIngredient, SplitItem } from "@/lib/recipes/split";

import { CookedButton, type CookedUse } from "./cooked-button";
import { DaysBadge } from "./recipe-parts";

// The "You have" / "You'll need" lists and "I cooked this", shared by the
// Spoonacular recipe page and the AI recipe page.

export function RecipeIngredients({
  have,
  need,
}: {
  have: SplitItem<InventoryListItem>[];
  need: SplitIngredient[];
}) {
  return (
    <>
      <section aria-labelledby="have" className="space-y-2">
        <h2 id="have" className="font-semibold">
          You have ({have.length})
        </h2>
        {have.length === 0 ? (
          <p className="text-sm text-muted-foreground">None of these are in your inventory.</p>
        ) : (
          <ul className="divide-y rounded-xl border bg-card">
            {have.map(({ ingredient, match }) => (
              <li
                key={match.itemId}
                className="flex items-start justify-between gap-3 px-3 py-2.5"
              >
                <div className="min-w-0">
                  <p className="text-sm">{ingredient.text}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    Your {shortItemName(match.itemName)}
                  </p>
                </div>
                <DaysBadge daysLeft={match.daysLeft} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {need.length > 0 && (
        <section aria-labelledby="need" className="space-y-2">
          <h2 id="need" className="font-semibold">
            You&apos;ll need ({need.length})
          </h2>
          <ul className="divide-y rounded-xl border bg-card">
            {need.map((ingredient, index) => (
              <li key={`${ingredient.text}-${index}`} className="flex justify-between gap-3 px-3 py-2.5 text-sm">
                <span>{ingredient.text}</span>
                {ingredient.staple && <span className="shrink-0 text-xs text-muted-foreground">pantry</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

/** "I cooked this" for the items in "You have". */
export function CookedForRecipe({ have }: { have: SplitItem<InventoryListItem>[] }) {
  const uses: CookedUse[] = have.map(({ item, match }) => ({
    itemId: item.id,
    version: item.version,
    name: item.name,
    quantity: item.quantity,
    unit: item.unit,
    daysLeft: match.daysLeft,
  }));
  return <CookedButton uses={uses} />;
}
