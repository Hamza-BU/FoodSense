import type { Metadata } from "next";
import { eq } from "drizzle-orm";
import { Suspense } from "react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { db } from "@/db";
import { profiles, pushSubscriptions } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { getEmailConfig } from "@/lib/email-server";

import { NotificationSettings } from "./notification-settings";

export const metadata: Metadata = { title: "Settings · FoodSense" };

// /settings: notification preferences (daily push alerts, alert time,
// daily email). Not a bottom tab; reached from the header Sheet.
export default function SettingsPage() {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
      <Suspense fallback={<SettingsSkeleton />}>
        <SettingsContent />
      </Suspense>
    </div>
  );
}

async function SettingsContent() {
  const user = await requireUser();
  const [[profile], subscriptions] = await Promise.all([
    db
      .select({
        timezone: profiles.timezone,
        notifyPush: profiles.notifyPush,
        notifyHour: profiles.notifyHour,
        notifyEmail: profiles.notifyEmail,
      })
      .from(profiles)
      .where(eq(profiles.id, user.id))
      .limit(1),
    // Only this user's own subscriptions: used to tell whether THIS browser's
    // subscription is saved on the server.
    db
      .select({ endpoint: pushSubscriptions.endpoint })
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, user.id)),
  ]);

  return (
    <NotificationSettings
      timeZone={profile?.timezone ?? "UTC"}
      notifyPush={profile?.notifyPush ?? false}
      notifyHour={profile?.notifyHour ?? 18}
      savedEndpoints={subscriptions.map((s) => s.endpoint)}
      notifyEmail={profile?.notifyEmail ?? false}
      // The address from the verified session: where daily emails go.
      emailAddress={user.email}
      emailConfigured={getEmailConfig() !== null}
    />
  );
}

function SettingsSkeleton() {
  return (
    <Card aria-hidden="true">
      <CardHeader>
        <CardTitle>
          <span className="block h-5 w-40 animate-pulse rounded bg-muted" />
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="h-11 animate-pulse rounded-lg bg-muted" />
        <div className="h-11 animate-pulse rounded-lg bg-muted" />
      </CardContent>
    </Card>
  );
}
