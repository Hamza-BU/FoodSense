import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default function AddPage() {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold tracking-tight">Add food</h1>
      <Card>
        <CardHeader>
          <CardTitle>Coming soon</CardTitle>
          <CardDescription>Quick ways to add items.</CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
            <li>Scan a barcode</li>
            <li>Snap a photo of your receipt</li>
            <li>Enter an item manually</li>
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
