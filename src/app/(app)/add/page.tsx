import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight, PencilLine, ReceiptText, ScanBarcode } from "lucide-react";

import { Badge } from "@/components/ui/badge";

export const metadata: Metadata = { title: "Add food · FoodSense" };

const cardClass =
  "flex min-h-24 w-full items-center gap-4 rounded-xl border bg-card p-4 text-card-foreground";

export default function AddPage() {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold tracking-tight">Add food</h1>
      <ul className="space-y-3">
        <li>
          <Link
            href="/add/manual"
            className={`${cardClass} transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none active:bg-muted`}
          >
            <OptionIcon icon={PencilLine} />
            <span className="min-w-0 flex-1">
              <span className="block text-base font-semibold">Add manually</span>
              <span className="block text-sm text-muted-foreground">
                Type in the name, category and where it&apos;s stored.
              </span>
            </span>
            <ChevronRight className="size-5 text-muted-foreground" aria-hidden="true" />
          </Link>
        </li>
        <li>
          <Link
            href="/add/barcode"
            className={`${cardClass} transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none active:bg-muted`}
          >
            <OptionIcon icon={ScanBarcode} />
            <span className="min-w-0 flex-1">
              <span className="block text-base font-semibold">Scan barcode</span>
              <span className="block text-sm text-muted-foreground">
                Look up a product by its barcode and add it in one tap.
              </span>
            </span>
            <ChevronRight className="size-5 text-muted-foreground" aria-hidden="true" />
          </Link>
        </li>
        <ComingSoonOption
          icon={ReceiptText}
          title="Scan receipt"
          description="Snap your receipt to add a whole shop at once."
        />
      </ul>
    </div>
  );
}

function OptionIcon({ icon: Icon }: { icon: typeof PencilLine }) {
  return (
    <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
      <Icon className="size-6" aria-hidden="true" />
    </span>
  );
}

function ComingSoonOption({
  icon,
  title,
  description,
}: {
  icon: typeof PencilLine;
  title: string;
  description: string;
}) {
  return (
    <li>
      <div className={`${cardClass} opacity-60`} aria-disabled="true">
        <OptionIcon icon={icon} />
        <span className="min-w-0 flex-1">
          <span className="block text-base font-semibold">{title}</span>
          <span className="block text-sm text-muted-foreground">{description}</span>
        </span>
        <Badge variant="secondary">Coming soon</Badge>
      </div>
    </li>
  );
}
