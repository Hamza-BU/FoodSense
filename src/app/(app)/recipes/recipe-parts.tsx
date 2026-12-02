import Image from "next/image";
import { ChefHat } from "lucide-react";

import { expiryTone, relativeDays, type ExpiryTone } from "@/lib/expiry-status";
import { cn } from "@/lib/utils";

// Small pieces shared by /recipes and /recipes/[id] (server components).

const TONE_CLASSES: Record<ExpiryTone, string> = {
  danger: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300",
  warning: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300",
  neutral: "bg-muted text-muted-foreground",
};

/** "today" / "tomorrow" / "in 3 days", coloured like the inventory badges. */
export function DaysBadge({ daysLeft, className }: { daysLeft: number; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-xs font-medium",
        TONE_CLASSES[expiryTone(daysLeft)],
        className,
      )}
    >
      {daysLeft <= 1 ? `Expires ${relativeDays(daysLeft)}` : relativeDays(daysLeft)}
    </span>
  );
}

/** A recipe photo from Spoonacular's image host, or a placeholder. */
export function RecipeImage({
  src,
  size,
  className,
  wide = false,
}: {
  src: string | null;
  size: number;
  className?: string;
  /** Full width, 12rem tall (the recipe page's photo); otherwise a size×size square. */
  wide?: boolean;
}) {
  const box = wide ? { width: "100%", height: "12rem" } : { width: size, height: size };
  if (!src) {
    return (
      <div
        className={cn("flex items-center justify-center bg-muted text-muted-foreground", className)}
        style={box}
        aria-hidden="true"
      >
        <ChefHat className="size-6" />
      </div>
    );
  }
  return (
    <Image
      src={src}
      alt=""
      width={size}
      height={size}
      // Spoonacular already serves sized images; skip our optimizer.
      unoptimized
      className={cn("object-cover", className)}
      style={box}
    />
  );
}

/** Required by Spoonacular's terms: a visible link back to Spoonacular. */
export function SpoonacularAttribution({ recipeUrl }: { recipeUrl?: string | null }) {
  return (
    <p className="text-center text-xs text-muted-foreground">
      Recipe data{" "}
      <a
        href={recipeUrl ?? "https://spoonacular.com/food-api"}
        target="_blank"
        rel="noopener noreferrer"
        className="underline underline-offset-2 hover:text-foreground"
      >
        powered by Spoonacular
      </a>
    </p>
  );
}
