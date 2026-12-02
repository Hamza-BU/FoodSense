"use client";

import "./globals.css";

import { ErrorState } from "@/components/error-state";

// Last resort: an error in the root layout itself. Replaces the whole document,
// so it brings its own <html>/<body> (and imports the global styles).
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en">
      <body className="antialiased">
        <title>Something went wrong · FoodSense</title>
        <main className="mx-auto flex min-h-dvh max-w-md items-center px-4">
          <div className="w-full">
            <ErrorState error={error} retry={retry} />
          </div>
        </main>
      </body>
    </html>
  );
}
