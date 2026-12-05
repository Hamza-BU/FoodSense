"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTransition } from "react";

import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { INSIGHT_RANGES, insightsHref, type InsightRange } from "@/lib/insights";

/**
 * 4 weeks / 8 weeks / All time. Holds no state: the range lives in the URL
 * (?range=), and the server renders the dashboard for it.
 */
export function RangeToggle({ range }: { range: InsightRange }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <div className="flex items-center gap-2">
      <ToggleGroup
        aria-label="Time range"
        className="grid w-full grid-cols-3 gap-1 rounded-lg bg-muted p-1"
        value={[range]}
        onValueChange={(next: string[]) => {
          // Ignore taps that would deselect the current range.
          const picked = next[0] as InsightRange | undefined;
          if (!picked || picked === range) return;
          startTransition(() => router.push(insightsHref(picked), { scroll: false }));
        }}
      >
        {INSIGHT_RANGES.map(({ value, label }) => (
          <ToggleGroupItem
            key={value}
            value={value}
            className="h-8 text-sm font-medium text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm"
          >
            {label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <Loader2
        className={pending ? "size-4 shrink-0 animate-spin text-muted-foreground" : "size-4 shrink-0 opacity-0"}
        aria-hidden="true"
      />
      {pending && (
        <span className="sr-only" role="status">
          Loading
        </span>
      )}
    </div>
  );
}
