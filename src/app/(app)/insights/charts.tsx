"use client";

import dynamic from "next/dynamic";

import { ChartSkeleton } from "./chart-parts";

// Recharts measures its container in the browser (ResponsiveContainer), so
// the charts are client-only: rendering them on the server would only produce
// an empty 0×0 chart and a hydration mismatch.

export const WasteChart = dynamic(() => import("./waste-chart"), {
  ssr: false,
  loading: () => <ChartSkeleton />,
});

export const UsedVsWastedChart = dynamic(() => import("./used-vs-wasted-chart"), {
  ssr: false,
  loading: () => <ChartSkeleton />,
});
