"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from "recharts";

import { pluralItems, type ChartBucket } from "@/lib/insights";

import { axisTick, CHART_HEIGHT, TooltipBox } from "./chart-parts";

/**
 * Items used vs wasted per week (or month), stacked. Wasted sits on the
 * baseline so its trend is easy to compare; a 2px card-coloured stroke keeps
 * the two segments apart (not only by colour).
 */
export default function UsedVsWastedChart({
  buckets,
  granularity,
}: {
  buckets: ChartBucket[];
  granularity: "week" | "month";
}) {
  const renderTooltip = ({ active, payload }: TooltipContentProps) => {
    const datum = payload?.[0]?.payload as ChartBucket | undefined;
    if (!active || !datum) return null;
    const total = datum.usedItems + datum.wastedItems;
    return (
      <TooltipBox title={granularity === "week" ? `Week of ${datum.label}` : datum.label}>
        {total === 0 ? (
          <p>Nothing logged</p>
        ) : (
          <>
            <p>Used: {pluralItems(datum.usedItems)}</p>
            <p>Wasted: {pluralItems(datum.wastedItems)}</p>
          </>
        )}
      </TooltipBox>
    );
  };

  return (
    <div aria-hidden="true">
      <ResponsiveContainer width="100%" height={CHART_HEIGHT}>
        <BarChart data={buckets} margin={{ top: 8, right: 4, bottom: 0, left: 0 }} accessibilityLayer={false}>
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis dataKey="label" tick={axisTick} tickLine={false} axisLine={false} minTickGap={8} />
          <YAxis tick={axisTick} tickLine={false} axisLine={false} width={44} allowDecimals={false} />
          <Tooltip
            content={renderTooltip}
            cursor={{ fill: "var(--muted)", opacity: 0.6 }}
            isAnimationActive={false}
          />
          <Bar
            dataKey="wastedItems"
            stackId="items"
            fill="var(--chart-wasted)"
            stroke="var(--card)"
            strokeWidth={2}
            maxBarSize={32}
            isAnimationActive={false}
          />
          <Bar
            dataKey="usedItems"
            stackId="items"
            fill="var(--chart-used)"
            stroke="var(--card)"
            strokeWidth={2}
            radius={[4, 4, 0, 0]}
            maxBarSize={32}
            isAnimationActive={false}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
