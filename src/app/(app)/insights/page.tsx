import type { Metadata } from "next";
import Link from "next/link";
import { ArrowDown, ArrowUp, BarChart3, Lightbulb, Minus, PartyPopper } from "lucide-react";
import { Suspense } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireActiveHousehold } from "@/lib/household";
import {
  formatEstimate,
  parseInsightRange,
  pluralItems,
  rangePhrase,
  usedVsWastedSummary,
  wasteSummary,
  type CategoryWaste,
  type ChartBucket,
  type Insights,
  type RepeatedItem,
  type Tally,
} from "@/lib/insights";
import { getInsights } from "@/lib/insights-server";
import { today } from "@/lib/expiry";
import { userTimeZone } from "@/lib/user-time";
import { cn } from "@/lib/utils";

import { UsedVsWastedChart, WasteChart } from "./charts";
import { RangeToggle } from "./range-toggle";

export const metadata: Metadata = { title: "Insights · FoodSense" };

// /insights?range=4w|8w|all (default 8 weeks). See src/lib/insights.ts.
export default function InsightsPage({ searchParams }: PageProps<"/insights">) {
  return (
    <div className="space-y-4 pb-24">
      <h1 className="text-2xl font-bold tracking-tight">Insights</h1>
      {/* searchParams is request data: read it inside the boundary (Cache Components). */}
      <Suspense fallback={<InsightsSkeleton />}>
        <InsightsLoader searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function InsightsLoader({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const range = parseInsightRange((await searchParams).range);
  // Membership is verified inside requireActiveHousehold(); only this
  // household's events are read. Weeks are in the user's own timezone.
  const household = await requireActiveHousehold();
  const timeZone = await userTimeZone(household.userId);
  const insights = await getInsights({
    householdId: household.id,
    range,
    today: today(timeZone),
    timeZone,
  });

  if (!insights) return <NoEvents />;
  return <Dashboard insights={insights} />;
}

function Dashboard({ insights }: { insights: Insights }) {
  const { buckets, granularity } = insights;
  const per = granularity === "week" ? "week" : "month";
  return (
    <div className="space-y-4">
      <RangeToggle range={insights.range} />
      <SummaryTiles insights={insights} />

      <Card>
        <CardHeader>
          <CardTitle>Waste per {per}</CardTitle>
          <CardDescription>Estimated value of the food thrown away</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <WasteChart buckets={buckets} granularity={granularity} />
          <p className="text-sm text-muted-foreground">{wasteSummary(insights)}</p>
          <DataTable buckets={buckets} granularity={granularity} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Used vs wasted</CardTitle>
          <CardDescription>Items per {per}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Legend />
          <UsedVsWastedChart buckets={buckets} granularity={granularity} />
          <p className="text-sm text-muted-foreground">{usedVsWastedSummary(insights)}</p>
        </CardContent>
      </Card>

      {insights.topCategories.length > 0 && <TopCategories rows={insights.topCategories} />}
      {insights.repeated.length > 0 && <RepeatedItems rows={insights.repeated} />}

      <p className="px-1 text-xs text-muted-foreground">
        Dollar amounts (~) are estimates: the prices you entered, or a typical price for the
        category when there isn&apos;t one. Undone actions aren&apos;t counted.
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Summary tiles

function money(t: Tally, suffix: string): string {
  return t.cents !== null ? `${formatEstimate(t.cents)} ${suffix}` : "Value unknown";
}

function SummaryTiles({ insights }: { insights: Insights }) {
  const { thisWeek, totals, change } = insights;
  const wasted = thisWeek.wasted;
  const used = thisWeek.used;
  const rate = totals.usedRate;
  const ChangeIcon = change.direction === "up" ? ArrowUp : change.direction === "down" ? ArrowDown : Minus;

  return (
    <ul className="grid grid-cols-2 gap-3">
      <Tile label="Wasted this week">
        {wasted.items === 0 ? (
          <>
            <TileValue className="flex items-center gap-1.5">
              {used.items > 0 && <PartyPopper className="size-5 text-primary" aria-hidden="true" />}
              None
            </TileValue>
            <TileNote>{used.items > 0 ? "Nothing wasted this week!" : "Nothing logged yet this week"}</TileNote>
          </>
        ) : (
          <>
            <TileValue>{pluralItems(wasted.items)}</TileValue>
            <TileNote>{money(wasted, "est.")}</TileNote>
          </>
        )}
      </Tile>

      <Tile label="Saved this week">
        <TileValue>{pluralItems(used.items)} used</TileValue>
        <TileNote>{used.items === 0 ? "Mark food as used to see it here" : money(used, "of food, est.")}</TileNote>
      </Tile>

      <Tile label="Used vs wasted">
        <TileValue>{rate === null ? "–" : `${Math.round(rate * 100)}% used`}</TileValue>
        <TileNote>
          {rate === null
            ? `Nothing logged in ${rangePhrase(insights.range)}`
            : `${totals.used.items} used · ${totals.wasted.items} wasted, ${rangePhrase(insights.range)}`}
        </TileNote>
      </Tile>

      <Tile label="Waste vs last week">
        <TileValue
          className={cn(
            "flex items-start gap-1 text-base leading-snug",
            change.direction === "down" && "text-primary",
            change.direction === "up" && "text-amber-700 dark:text-amber-400",
          )}
        >
          <ChangeIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {change.text}
        </TileValue>
      </Tile>
    </ul>
  );
}

function Tile({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <li className="flex flex-col gap-1 rounded-xl border bg-card p-3">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      {children}
    </li>
  );
}

function TileValue({ className, children }: { className?: string; children: React.ReactNode }) {
  return <p className={cn("text-xl font-semibold tracking-tight", className)}>{children}</p>;
}

function TileNote({ children }: { children: React.ReactNode }) {
  return <p className="text-xs text-muted-foreground">{children}</p>;
}

// ---------------------------------------------------------------------------
// Chart extras

function Legend() {
  return (
    <ul className="flex gap-4 text-sm" aria-hidden="true">
      <li className="flex items-center gap-1.5">
        <span className="size-3 rounded-sm bg-chart-used" />
        Used
      </li>
      <li className="flex items-center gap-1.5">
        <span className="size-3 rounded-sm bg-chart-wasted" />
        Wasted
      </li>
    </ul>
  );
}

/** The numbers behind both charts, as a table (collapsed). */
function DataTable({ buckets, granularity }: { buckets: ChartBucket[]; granularity: "week" | "month" }) {
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-muted-foreground hover:text-foreground">Show as table</summary>
      <table className="mt-2 w-full text-left">
        <thead className="text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="py-1 font-medium">{granularity === "week" ? "Week of" : "Month"}</th>
            <th scope="col" className="py-1 text-right font-medium">Used</th>
            <th scope="col" className="py-1 text-right font-medium">Wasted</th>
            <th scope="col" className="py-1 text-right font-medium">Value wasted</th>
          </tr>
        </thead>
        <tbody>
          {[...buckets].reverse().map((b) => (
            <tr key={b.start} className="border-t">
              <th scope="row" className="py-1 font-normal">{b.label}</th>
              <td className="py-1 text-right tabular-nums">{b.usedItems}</td>
              <td className="py-1 text-right tabular-nums">{b.wastedItems}</td>
              <td className="py-1 text-right tabular-nums">
                {b.wastedCents > 0 ? formatEstimate(b.wastedCents) : b.wastedItems > 0 ? "unknown" : "–"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

// ---------------------------------------------------------------------------
// Lists

function TopCategories({ rows }: { rows: CategoryWaste[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Top wasted categories</CardTitle>
      </CardHeader>
      <CardContent>
        <ol className="space-y-3">
          {rows.map((row) => (
            <li key={row.slug} className="space-y-1">
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="truncate font-medium">{row.name}</span>
                <span className="shrink-0 text-muted-foreground tabular-nums">
                  {pluralItems(row.items)}
                  {row.cents !== null && ` · ${formatEstimate(row.cents)}`}
                </span>
              </div>
              <div className="h-2 rounded-full bg-muted" aria-hidden="true">
                <div
                  className="h-2 rounded-full bg-chart-wasted"
                  style={{ width: `${Math.max(4, Math.round(row.share * 100))}%` }}
                />
              </div>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}

function RepeatedItems({ rows }: { rows: RepeatedItem[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Most wasted items</CardTitle>
        <CardDescription>Thrown away more than once</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="divide-y">
          {rows.map((row) => (
            <li key={row.name} className="space-y-1 py-2.5 first:pt-0 last:pb-0">
              <div className="flex items-center justify-between gap-3">
                <span className="truncate font-medium">{row.name}</span>
                <Badge variant="destructive">wasted {row.times} times</Badge>
              </div>
              <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
                <Lightbulb className="size-3.5 shrink-0" aria-hidden="true" />
                {row.tip}
              </p>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Empty and loading states

function NoEvents() {
  return (
    <div className="flex flex-col items-center rounded-xl border px-6 py-10 text-center">
      <BarChart3 className="size-8 text-muted-foreground" aria-hidden="true" />
      <p className="mt-3 text-lg font-semibold">No stats yet</p>
      <p className="mt-1 text-sm text-muted-foreground">
        Mark items as used or wasted and your stats will show up here.
      </p>
      <Button size="lg" className="mt-5 h-12 text-base" nativeButton={false} render={<Link href="/inventory" />}>
        Go to inventory
      </Button>
    </div>
  );
}

function InsightsSkeleton() {
  return (
    <div className="space-y-4" aria-hidden="true">
      <div className="h-10 animate-pulse rounded-lg bg-muted" />
      <div className="grid grid-cols-2 gap-3">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-24 animate-pulse rounded-xl bg-muted" />
        ))}
      </div>
      <div className="h-80 animate-pulse rounded-xl bg-muted" />
    </div>
  );
}
