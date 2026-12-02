"use client";

import { ErrorState } from "@/components/error-state";

// Errors in an app page: shown inside the app shell (header and tab bar stay),
// so the user can retry or go elsewhere instead of facing a blank screen.
export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ErrorState error={error} retry={retry} />;
}
