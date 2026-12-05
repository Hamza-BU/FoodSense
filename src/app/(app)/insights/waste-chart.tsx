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

import { formatEstimate, pluralItems, type ChartBucket } from "@/lib/insights";

import { axisTick, CHART_HEIGHT, dollarTick, TooltipBox } from "./chart-parts";

type Datum = ChartBucket & { dollars: number };

/** Estimated dollars wasted per week (or month), item count in the tooltip. */
export default function WasteChart({
  buckets,
  granularity,
}: {
  buckets: ChartBucket[];
  granularity: "week" | "month";
}) {
  const data: Datum[] = buckets.map((b) => ({ ...b, dollars: b.wastedCents / 100 }));

  const renderTooltip = ({ active, payload }: TooltipContentProps) => {
    const datum = payload?.[0]?.payload as Datum | undefined;
    if (!active || !datum) return null;
    return (
      <TooltipBox title={granularity === "week" ? `Week of ${datum.label}` : datum.label}>
        {datum.wastedItems === 0 ? (
          <p>Nothing wasted</p>
        ) : (
          <>
            <p>
              {datum.wastedCents > 0 ? `${formatEstimate(datum.wastedCents)} wasted` : "Value unknown"}
            </p>
            <p>{pluralItems(datum.wastedItems)}</p>
            {datum.wastedUnvalued > 0 && datum.wastedCents > 0 && (
              <p className="text-xs">{datum.wastedUnvalued} without a price</p>
            )}
          </>
        )}
      </TooltipBox>
    );
  };

  return (
    // The text summary under the chart says the same thing for screen readers.
    <div aria-hidden="true">
      <ResponsiveContainer width="100%" height={CHART_HEIGHT}>
        <BarChart data={data} margin={{ top: 8, right: 4, bottom: 0, left: 0 }} accessibilityLayer={false}>
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis dataKey="label" tick={axisTick} tickLine={false} axisLine={false} minTickGap={8} />
          <YAxis
            tick={axisTick}
            tickLine={false}
            axisLine={false}
            width={44}
            tickFormatter={dollarTick}
            allowDecimals
          />
          <Tooltip
            content={renderTooltip}
            cursor={{ fill: "var(--muted)", opacity: 0.6 }}
            isAnimationActive={false}
          />
          <Bar
            dataKey="dollars"
            fill="var(--chart-wasted)"
            radius={[4, 4, 0, 0]}
            maxBarSize={32}
            isAnimationActive={false}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
