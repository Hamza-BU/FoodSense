"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChartPie, ChefHat, PlusCircle, Refrigerator } from "lucide-react";
import { cn } from "@/lib/utils";

const tabs = [
  { href: "/inventory", label: "Inventory", icon: Refrigerator },
  { href: "/add", label: "Add", icon: PlusCircle },
  { href: "/recipes", label: "Recipes", icon: ChefHat },
  { href: "/insights", label: "Insights", icon: ChartPie },
] as const;

export function BottomNav() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-40 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur supports-[backdrop-filter]:bg-background/80"
    >
      <ul className="mx-auto grid h-16 max-w-md grid-cols-4">
        {tabs.map(({ href, label, icon: Icon }) => {
          const active = pathname === href || pathname.startsWith(`${href}/`);
          return (
            <li key={href}>
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex h-full flex-col items-center justify-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground",
                  active && "text-primary hover:text-primary",
                )}
              >
                <Icon className="size-5" aria-hidden="true" />
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
