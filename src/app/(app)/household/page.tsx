import type { Metadata } from "next";
import { Suspense } from "react";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { getLearnedShelfLife } from "@/lib/expiry-server";
import { getHouseholdMembers, requireActiveHousehold } from "@/lib/household";

import {
  InviteCodeCard,
  LeaveHouseholdButton,
  RenameHouseholdForm,
} from "./household-settings";
import { LearnedShelfLifeCard } from "./learned-shelf-life";

export const metadata: Metadata = { title: "Household settings · FoodSense" };

export default function HouseholdPage() {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold tracking-tight">Household settings</h1>
      <Suspense fallback={<SettingsSkeleton />}>
        <HouseholdSettings />
      </Suspense>
    </div>
  );
}

async function HouseholdSettings() {
  // Membership is verified inside requireActiveHousehold(); only then do we
  // load members for this household id.
  const household = await requireActiveHousehold();
  const [members, learned] = await Promise.all([
    getHouseholdMembers(household.id),
    getLearnedShelfLife(household.id),
  ]);
  const isOwner = household.role === "owner";

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Name</CardTitle>
          {!isOwner && (
            <CardDescription>Only the owner can rename the household.</CardDescription>
          )}
        </CardHeader>
        <CardContent>
          {isOwner ? (
            <RenameHouseholdForm
              // Remount with fresh defaults if the name changes elsewhere.
              key={household.name}
              householdId={household.id}
              name={household.name}
            />
          ) : (
            <p className="text-lg font-medium">{household.name}</p>
          )}
        </CardContent>
      </Card>

      <InviteCodeCard
        householdId={household.id}
        inviteCode={household.inviteCode}
        isOwner={isOwner}
      />

      <Card>
        <CardHeader>
          <CardTitle>Members</CardTitle>
          <CardDescription>
            {members.length} {members.length === 1 ? "person" : "people"}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="divide-y">
            {members.map((m) => (
              <li
                key={m.userId}
                className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
              >
                <span className="min-w-0 truncate">
                  {m.displayName ?? "Unnamed member"}
                  {m.userId === household.userId && (
                    <span className="text-muted-foreground"> (you)</span>
                  )}
                </span>
                <Badge variant={m.role === "owner" ? "default" : "secondary"}>
                  {m.role === "owner" ? "Owner" : "Member"}
                </Badge>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      <LearnedShelfLifeCard learn={learned.learn} rows={learned.rows} />

      <LeaveHouseholdButton
        householdId={household.id}
        householdName={household.name}
        isLastMember={members.length === 1}
        isOwner={isOwner}
      />
    </>
  );
}

function SettingsSkeleton() {
  return (
    <div className="space-y-4" aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-32 animate-pulse rounded-xl bg-muted" />
      ))}
    </div>
  );
}
