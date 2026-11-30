import { Suspense } from "react";

import { AppHeaderContent, AppHeaderSkeleton } from "@/components/app-header";
import { BottomNav, BottomNavTabs } from "@/components/bottom-nav";

export default function AppLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col">
      <header className="sticky top-0 z-30 border-b bg-background/95 pt-[env(safe-area-inset-top)] backdrop-blur supports-[backdrop-filter]:bg-background/80">
        <div className="flex h-12 items-center justify-between gap-2 px-4">
          {/* AppHeaderContent calls requireActiveHousehold(): logged-in users
              without a household are sent to /onboarding. It reads the
              session, so it streams in behind a boundary (Cache Components). */}
          <Suspense fallback={<AppHeaderSkeleton />}>
            <AppHeaderContent />
          </Suspense>
        </div>
      </header>

      {/* Bottom padding = tab bar height (4rem) + safe area + breathing room */}
      <main className="flex-1 px-4 pt-6 pb-[calc(5.5rem+env(safe-area-inset-bottom))]">
        {children}
      </main>

      {/* The active tab comes from the URL, which on dynamic routes is only
          known at request time; until then the tabs render unhighlighted. */}
      <Suspense fallback={<BottomNavTabs pathname={null} />}>
        <BottomNav />
      </Suspense>
    </div>
  );
}
