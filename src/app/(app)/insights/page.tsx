import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default function InsightsPage() {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold tracking-tight">Insights</h1>
      <Card>
        <CardHeader>
          <CardTitle>Coming soon</CardTitle>
          <CardDescription>See how much food you save.</CardDescription>
        </CardHeader>
        <CardContent>
          <p className="text-muted-foreground">
            Waste analytics charts: what you used versus what you threw away,
            over time.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
