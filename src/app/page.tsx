import Link from "next/link";
import { Button } from "@/components/ui/button";

export default function Home() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center px-6 py-16 text-center">
      <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">
        FoodSense
      </h1>
      <p className="mt-4 max-w-md text-lg text-muted-foreground sm:text-xl">
        Waste less food. Know what&apos;s in your fridge.
      </p>
      <Button
        size="lg"
        className="mt-8 h-11 px-6 text-base"
        nativeButton={false}
        render={<Link href="/inventory" />}
      >
        Open app
      </Button>
    </main>
  );
}
