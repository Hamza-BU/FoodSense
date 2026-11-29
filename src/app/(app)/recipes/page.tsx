import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default function RecipesPage() {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold tracking-tight">Recipes</h1>
      <Card>
        <CardHeader>
          <CardTitle>Coming soon</CardTitle>
          <CardDescription>Cook with what you already have.</CardDescription>
        </CardHeader>
        <CardContent>
          <p className="text-muted-foreground">
            &quot;Use it up&quot; recipe suggestions based on the items that
            are about to expire.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
