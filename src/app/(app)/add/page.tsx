import type { Metadata } from "next";
import Link from "next/link";
import { Camera, ChevronRight, PencilLine, ReceiptText, ScanBarcode } from "lucide-react";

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
        <li>
          <Link
            href="/add/receipt"
            className={`${cardClass} transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none active:bg-muted`}
          >
            <OptionIcon icon={ReceiptText} />
            <span className="min-w-0 flex-1">
              <span className="block text-base font-semibold">Scan receipt</span>
              <span className="block text-sm text-muted-foreground">
                Snap your receipt to add a whole shop at once.
              </span>
            </span>
            <ChevronRight className="size-5 text-muted-foreground" aria-hidden="true" />
          </Link>
        </li>
        <li>
          <Link
            href="/add/fridge"
            className={`${cardClass} transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none active:bg-muted`}
          >
            <OptionIcon icon={Camera} />
            <span className="min-w-0 flex-1">
              <span className="block text-base font-semibold">Scan a shelf</span>
              <span className="block text-sm text-muted-foreground">
                Snap your fridge, freezer or pantry to update what you have.
              </span>
            </span>
            <ChevronRight className="size-5 text-muted-foreground" aria-hidden="true" />
          </Link>
        </li>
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
