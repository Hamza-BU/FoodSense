"use client";

import { BellOff, Info, Loader2, Mail, Send, Share, TriangleAlert } from "lucide-react";
import { useEffect, useState, useSyncExternalStore, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { sendTestEmail, updateNotifyEmail } from "@/lib/email-actions";
import { ALERT_HOURS, formatHour, vapidKeyToBytes } from "@/lib/push";
import {
  sendTestPush,
  subscribePush,
  unsubscribePush,
  updateNotifyHour,
} from "@/lib/push-actions";
import { isIos, isStandalone } from "@/lib/pwa-install";

// Daily expiry alert settings. Notification permission is ONLY requested when
// the user turns the toggle on (iPhone requires a tap, and asking on page
// load is bad manners). The service worker only runs in production builds,
// so push can't work under `npm run dev`.

const VAPID_PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "";
const SW_READY_TIMEOUT_MS = 10_000;

/**
 * checking: server render / hydration.
 * dev: `npm run dev` (no service worker).
 * ios-install: iPhone/iPad in the browser; push needs the Home Screen app.
 * unsupported: this browser has no Web Push.
 * not-configured: NEXT_PUBLIC_VAPID_PUBLIC_KEY is missing from the build.
 */
type Support = "checking" | "dev" | "ios-install" | "unsupported" | "not-configured" | "ready";
type Permission = NotificationPermission | "unknown";

function detectSupport(): Support {
  if (process.env.NODE_ENV !== "production") return "dev";
  if (isIos() && !isStandalone()) return "ios-install";
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    return "unsupported";
  }
  if (!VAPID_PUBLIC_KEY) return "not-configured";
  return "ready";
}

function readPermission(): Permission {
  return "Notification" in window ? Notification.permission : "unknown";
}

// Permission can change in the phone's settings while the app is in the
// background: re-check when it comes back.
function subscribeVisibility(onChange: () => void) {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}

async function serviceWorkerReady(): Promise<ServiceWorkerRegistration> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Service worker not ready")), SW_READY_TIMEOUT_MS);
  });
  try {
    return await Promise.race([navigator.serviceWorker.ready, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** This browser's current push subscription, if any (never waits for the worker). */
async function currentSubscription(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.getRegistration();
  return (await registration?.pushManager.getSubscription()) ?? null;
}

function sameKey(subscription: PushSubscription, key: Uint8Array): boolean {
  const existing = subscription.options.applicationServerKey;
  if (!existing) return false;
  const bytes = new Uint8Array(existing);
  return bytes.length === key.length && bytes.every((b, i) => b === key[i]);
}

export function NotificationSettings({
  timeZone,
  notifyPush: initialNotifyPush,
  notifyHour: initialNotifyHour,
  savedEndpoints,
  notifyEmail,
  emailAddress,
  emailConfigured,
}: {
  timeZone: string;
  notifyPush: boolean;
  notifyHour: number;
  savedEndpoints: string[];
  notifyEmail: boolean;
  emailAddress: string | null;
  /** Resend and the unsubscribe secret are set on the server. */
  emailConfigured: boolean;
}) {
  const support = useSyncExternalStore(subscribeVisibility, detectSupport, () => "checking" as const);
  const permission = useSyncExternalStore(subscribeVisibility, readPermission, () => "unknown" as const);

  const [notifyPush, setNotifyPush] = useState(initialNotifyPush);
  const [saved, setSaved] = useState(() => new Set(savedEndpoints));
  // undefined = still checking this browser's subscription.
  const [deviceEndpoint, setDeviceEndpoint] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [testing, startTest] = useTransition();
  const [notifyHour, setNotifyHour] = useState(initialNotifyHour);
  const [savingHour, startSavingHour] = useTransition();

  useEffect(() => {
    if (support !== "ready") return;
    let cancelled = false;
    currentSubscription()
      .then((sub) => {
        if (!cancelled) setDeviceEndpoint(sub?.endpoint ?? null);
      })
      .catch(() => {
        if (!cancelled) setDeviceEndpoint(null);
      });
    return () => {
      cancelled = true;
    };
  }, [support]);

  // On for THIS device = push is on for the user, this browser has a
  // subscription, and the server has it saved for this user.
  const enabledHere =
    notifyPush && typeof deviceEndpoint === "string" && saved.has(deviceEndpoint);
  const canToggle =
    support === "ready" && permission !== "denied" && deviceEndpoint !== undefined && !busy;

  async function enable() {
    setBusy(true);
    try {
      // Ask first, straight from the tap (iPhone only allows it from a user gesture).
      const result = await Notification.requestPermission();
      if (result !== "granted") {
        toast.info(
          result === "denied"
            ? "Notifications are blocked for FoodSense."
            : "Notifications weren't allowed.",
        );
        return;
      }

      const registration = await serviceWorkerReady();
      const key = vapidKeyToBytes(VAPID_PUBLIC_KEY);
      let subscription = await registration.pushManager.getSubscription();
      // A subscription made with an old VAPID key can't receive our pushes.
      if (subscription && !sameKey(subscription, key)) {
        await subscription.unsubscribe();
        subscription = null;
      }
      subscription ??= await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: key,
      });

      const saveResult = await subscribePush(subscription.toJSON());
      if (!saveResult.ok) {
        toast.error(saveResult.error);
        return;
      }
      const endpoint = subscription.endpoint;
      setDeviceEndpoint(endpoint);
      setSaved((prev) => new Set(prev).add(endpoint));
      setNotifyPush(true);
      toast.success("Daily expiry alerts are on.");
    } catch (error) {
      console.error("[FoodSense] couldn't turn on push", error);
      toast.error("Couldn't turn on alerts. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true);
    try {
      const subscription = await currentSubscription();
      const endpoint = subscription?.endpoint ?? null;
      await subscription?.unsubscribe();
      const result = await unsubscribePush(endpoint);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      setDeviceEndpoint(null);
      if (endpoint) {
        setSaved((prev) => {
          const next = new Set(prev);
          next.delete(endpoint);
          return next;
        });
      }
      setNotifyPush(false);
      toast.success("Daily expiry alerts are off.");
    } catch (error) {
      console.error("[FoodSense] couldn't turn off push", error);
      toast.error("Couldn't turn off alerts. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  function changeHour(hour: number) {
    const previous = notifyHour;
    setNotifyHour(hour);
    startSavingHour(async () => {
      const result = await updateNotifyHour(hour);
      if (result.ok) {
        toast.success(`Alerts will arrive around ${formatHour(hour)}.`);
      } else {
        setNotifyHour(previous);
        toast.error(result.error);
      }
    });
  }

  function sendTest() {
    startTest(async () => {
      const result = await sendTestPush();
      if (result.ok) toast.success(result.message ?? "Test sent.");
      else toast.error(result.error);
    });
  }

  const hours = ALERT_HOURS.includes(notifyHour) ? ALERT_HOURS : [...ALERT_HOURS, notifyHour].sort((a, b) => a - b);

  return (
    <div className="space-y-4">
      {support === "dev" && (
        <Notice icon={Info}>
          Push notifications need the service worker, which only runs in production. Test them
          with <code className="font-mono text-xs">npm run build</code> +{" "}
          <code className="font-mono text-xs">npm start</code>.
        </Notice>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Daily expiry alerts</CardTitle>
          <CardDescription>
            One notification a day when food is about to expire, so you can use it first.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <label className="flex min-h-11 items-center justify-between gap-3 text-sm font-medium">
            <span className="flex items-center gap-2">
              Notifications on this device
              {busy && <Loader2 className="size-4 animate-spin" aria-label="Working" />}
            </span>
            <Switch
              checked={enabledHere}
              disabled={!canToggle}
              onCheckedChange={(checked) => (checked ? enable() : disable())}
            />
          </label>

          <PushStatus support={support} permission={permission} />

          {enabledHere && (
            <Button variant="outline" className="h-11 w-full" onClick={sendTest} disabled={testing}>
              {testing ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Send aria-hidden="true" />}
              Send test notification
            </Button>
          )}

          <div className="space-y-2 border-t pt-4">
            <label htmlFor="notifyHour" className="text-sm font-medium">
              Alert time
            </label>
            <NativeSelect
              id="notifyHour"
              className="w-full [&_select]:h-11 [&_select]:text-base"
              value={String(notifyHour)}
              disabled={savingHour}
              onChange={(e) => changeHour(Number(e.target.value))}
            >
              {hours.map((hour) => (
                <NativeSelectOption key={hour} value={hour}>
                  {formatHour(hour)}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <p className="text-sm text-muted-foreground">
              Your timezone: <span className="font-medium text-foreground">{timeZone}</span>{" "}
              (detected from your device).
            </p>
          </div>
        </CardContent>
      </Card>

      <EmailSettings
        initialEnabled={notifyEmail}
        address={emailAddress}
        configured={emailConfigured}
        notifyHour={notifyHour}
      />
    </div>
  );
}

/** "Daily email": the same digest as the push, by email (off by default). */
function EmailSettings({
  initialEnabled,
  address,
  configured,
  notifyHour,
}: {
  initialEnabled: boolean;
  address: string | null;
  configured: boolean;
  notifyHour: number;
}) {
  const [enabled, setEnabled] = useState(initialEnabled);
  const [saving, startSaving] = useTransition();
  const [testing, startTest] = useTransition();
  const canToggle = configured && address !== null && !saving;

  function toggle(next: boolean) {
    setEnabled(next);
    startSaving(async () => {
      const result = await updateNotifyEmail(next);
      if (result.ok) {
        toast.success(next ? "Daily emails are on." : "Daily emails are off.");
      } else {
        setEnabled(!next);
        toast.error(result.error);
      }
    });
  }

  function sendTest() {
    startTest(async () => {
      const result = await sendTestEmail();
      if (result.ok) toast.success(result.message ?? "Test email sent.");
      else toast.error(result.error);
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Daily email</CardTitle>
        <CardDescription>The same daily alert, by email.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <label className="flex min-h-11 items-center justify-between gap-3 text-sm font-medium">
          <span className="flex items-center gap-2">
            Email me the daily alert
            {saving && <Loader2 className="size-4 animate-spin" aria-label="Saving" />}
          </span>
          <Switch checked={configured && enabled} disabled={!canToggle} onCheckedChange={toggle} />
        </label>

        {!configured ? (
          <Notice icon={TriangleAlert}>Email isn&apos;t set up yet.</Notice>
        ) : address === null ? (
          <Notice icon={TriangleAlert}>Your account has no email address.</Notice>
        ) : (
          <div className="space-y-1 text-sm text-muted-foreground">
            <p className="flex items-center gap-2">
              <Mail className="size-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 truncate font-medium text-foreground">{address}</span>
            </p>
            <p>Sent at {formatHour(notifyHour)} with the same items as your push alert.</p>
          </div>
        )}

        {configured && address !== null && enabled && (
          <Button variant="outline" className="h-11 w-full" onClick={sendTest} disabled={testing}>
            {testing ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Send aria-hidden="true" />}
            Send test email
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

function PushStatus({ support, permission }: { support: Support; permission: Permission }) {
  if (support === "ios-install") {
    return (
      <Notice icon={Share}>
        Add FoodSense to your Home Screen first to get notifications. In Safari, tap the Share
        button, then &ldquo;Add to Home Screen&rdquo;, and open FoodSense from there.
      </Notice>
    );
  }
  if (support === "unsupported") {
    return (
      <Notice icon={BellOff}>
        This browser doesn&apos;t support push notifications. Try Chrome on Android, or FoodSense
        added to the Home Screen on iPhone.
      </Notice>
    );
  }
  if (support === "not-configured") {
    return (
      <Notice icon={TriangleAlert}>
        Push isn&apos;t set up on this server yet (missing VAPID public key).
      </Notice>
    );
  }
  if (support === "ready" && permission === "denied") {
    return (
      <Notice icon={BellOff}>
        <span className="block font-medium text-foreground">Notifications are blocked.</span>
        To turn them back on: on iPhone, open Settings → Notifications → FoodSense and switch on
        Allow Notifications. On Android, long-press the FoodSense icon → App info → Notifications
        (in the browser: ⋮ → Settings → Site settings → Notifications). Then come back here.
      </Notice>
    );
  }
  return null;
}

function Notice({
  icon: Icon,
  children,
}: {
  icon: React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-start gap-2 rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <p>{children}</p>
    </div>
  );
}
