"use client";

import type { ReactNode } from "react";

// Shared bits for the Recharts charts on /insights. Colours are CSS variables
// from globals.css, so the charts follow light and dark mode.

export const CHART_HEIGHT = 220;

export const axisTick = { fontSize: 12, fill: "var(--muted-foreground)" };

/** "$20", "$2.50": y-axis ticks (values in dollars). */
export function dollarTick(value: number): string {
  return Number.isInteger(value) ? `$${value}` : `$${value.toFixed(2)}`;
}

export function TooltipBox({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-lg border bg-popover px-3 py-2 text-sm text-popover-foreground shadow-md">
      <p className="font-medium">{title}</p>
      <div className="mt-0.5 space-y-0.5 text-muted-foreground">{children}</div>
    </div>
  );
}

/** Fixed-height placeholder while a chart loads, so the page doesn't jump. */
export function ChartSkeleton() {
  return <div className="animate-pulse rounded-lg bg-muted" style={{ height: CHART_HEIGHT }} />;
}
