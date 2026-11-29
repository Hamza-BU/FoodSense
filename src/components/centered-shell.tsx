import Link from "next/link";

// Simple centered, mobile-first page frame used by auth and onboarding pages.
export function CenteredShell({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex flex-1 flex-col items-center justify-center px-4 py-10 pt-[calc(2.5rem+env(safe-area-inset-top))]">
      <Link
        href="/"
        className="mb-6 text-2xl font-bold tracking-tight text-primary"
      >
        FoodSense
      </Link>
      <div className="w-full max-w-sm">{children}</div>
    </main>
  );
}
