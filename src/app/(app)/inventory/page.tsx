import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default function InventoryPage() {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold tracking-tight">Inventory</h1>
      <Card>
        <CardHeader>
          <CardTitle>Coming soon</CardTitle>
          <CardDescription>
            Everything in your fridge, freezer and pantry.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
            <li>An &quot;Expiring soon&quot; list at the top</li>
            <li>Filters by location and category</li>
            <li>Search across all items</li>
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
