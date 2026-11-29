import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getActiveHousehold } from "@/lib/household";

import { CreateHouseholdForm, JoinHouseholdForm } from "./onboarding-forms";

export const metadata: Metadata = { title: "Set up your household · FoodSense" };

// Logged-in only (enforced by the proxy; the actions re-check on the server).
export default function OnboardingPage() {
  return (
    <div className="space-y-4">
      <div className="space-y-1 text-center">
        <h1 className="text-xl font-semibold tracking-tight">
          Set up your household
        </h1>
        <p className="text-sm text-muted-foreground">
          Everyone in a household shares one fridge, freezer and pantry.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Create a household</CardTitle>
          <CardDescription>Start fresh and invite others later.</CardDescription>
        </CardHeader>
        <CardContent>
          <CreateHouseholdForm />
        </CardContent>
      </Card>

      <div className="flex items-center gap-3 text-xs uppercase text-muted-foreground">
        <span className="h-px flex-1 bg-border" />
        or
        <span className="h-px flex-1 bg-border" />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Join with a code</CardTitle>
          <CardDescription>
            Ask someone in the household for their 6-character code.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <JoinHouseholdForm />
        </CardContent>
      </Card>

      <Suspense fallback={null}>
        <BackToApp />
      </Suspense>
    </div>
  );
}

// Shown only when the user already has a household to go back to.
async function BackToApp() {
  const household = await getActiveHousehold();
  if (!household) return null;
  return (
    <p className="text-center text-sm">
      <Link
        href="/inventory"
        className="font-medium text-primary underline-offset-4 hover:underline"
      >
        ← Back to {household.name}
      </Link>
    </p>
  );
}
