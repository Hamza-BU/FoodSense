import Link from "next/link";
import { Suspense } from "react";

import { Button } from "@/components/ui/button";
import { getCurrentUser } from "@/lib/auth";

export default function Home() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center px-6 pt-[calc(4rem+env(safe-area-inset-top))] pb-[calc(4rem+env(safe-area-inset-bottom))] text-center">
      <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">
        FoodSense
      </h1>
      <p className="mt-4 max-w-md text-lg text-muted-foreground sm:text-xl">
        Waste less food. Know what&apos;s in your fridge.
      </p>
      {/* The buttons depend on the session, so they stream in behind a boundary
          while the rest of the page is served from the static shell. */}
      <Suspense fallback={<div className="mt-8 h-11" aria-hidden="true" />}>
        <HomeActions />
      </Suspense>
    </main>
  );
}

async function HomeActions() {
  const user = await getCurrentUser();
  const buttonClass = "h-11 px-6 text-base";

  if (user) {
    return (
      <Button
        size="lg"
        className={`mt-8 ${buttonClass}`}
        nativeButton={false}
        render={<Link href="/inventory" />}
      >
        Open app
      </Button>
    );
  }

  return (
    <div className="mt-8 flex w-full max-w-xs flex-col gap-3 sm:max-w-none sm:flex-row sm:justify-center">
      <Button
        size="lg"
        className={buttonClass}
        nativeButton={false}
        render={<Link href="/signup" />}
      >
        Sign up
      </Button>
      <Button
        size="lg"
        variant="outline"
        className={buttonClass}
        nativeButton={false}
        render={<Link href="/login" />}
      >
        Log in
      </Button>
    </div>
  );
}
