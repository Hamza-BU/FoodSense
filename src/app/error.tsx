"use client";

import { ErrorState } from "@/components/error-state";

// Errors below the root layout that no closer error.tsx catches, including the
// (app) layout itself (e.g. the header's household check failing).
export default function RootError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md items-center px-4 py-[max(1rem,env(safe-area-inset-top))]">
      <div className="w-full">
        <ErrorState error={error} retry={retry} />
      </div>
    </main>
  );
}
