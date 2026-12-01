// Web Push: pure helpers, safe to use anywhere (server, client, tests).
// Sending lives in src/lib/push-server.ts; the service worker
// (public/sw.js) shows what buildDigestPushPayload() returns.

import { buildDigestMessage, type DigestPayload } from "./digest";

/** The JSON the service worker's `push` handler reads. Keep in sync with public/sw.js. */
export type PushPayload = {
  title: string;
  body: string;
  /** Opened when the notification is tapped. */
  url: string;
  /** Same tag = a newer notification replaces the older one instead of stacking. */
  tag: string;
};

export const DIGEST_PUSH_TAG = "expiry-digest";
export const DIGEST_PUSH_URL = "/inventory?view=expiring";

/** The daily digest as a push notification; the text comes from buildDigestMessage(). */
export function buildDigestPushPayload(digest: { payload: DigestPayload }): PushPayload {
  return {
    title: "FoodSense",
    body: buildDigestMessage(digest.payload),
    url: DIGEST_PUSH_URL,
    tag: DIGEST_PUSH_TAG,
  };
}

/** The "Send test notification" button on /settings. Shares the digest's tag. */
export function buildTestPushPayload(): PushPayload {
  return {
    title: "FoodSense",
    body: "Test notification: daily expiry alerts are working on this device.",
    url: DIGEST_PUSH_URL,
    tag: DIGEST_PUSH_TAG,
  };
}

export type PushDecision =
  | { send: true }
  | { send: false; reason: "push-disabled" | "no-subscriptions" };

/** Whether deliverDigest() should send a push for this user. */
export function shouldSendPush({
  notifyPush,
  subscriptionCount,
}: {
  notifyPush: boolean;
  subscriptionCount: number;
}): PushDecision {
  if (!notifyPush) return { send: false, reason: "push-disabled" };
  if (subscriptionCount === 0) return { send: false, reason: "no-subscriptions" };
  return { send: true };
}

/** The push service says this subscription no longer exists: delete it. */
export function isGoneSubscriptionStatus(statusCode: number | undefined): boolean {
  return statusCode === 404 || statusCode === 410;
}

/** Choices for "Alert time" on /settings: 7 AM to 10 PM (stored as notify_hour). */
export const ALERT_HOURS: readonly number[] = Array.from({ length: 16 }, (_, i) => i + 7);

/** 0 → "12 AM", 7 → "7 AM", 12 → "12 PM", 18 → "6 PM". */
export function formatHour(hour: number): string {
  const suffix = hour < 12 ? "AM" : "PM";
  const h = hour % 12 === 0 ? 12 : hour % 12;
  return `${h} ${suffix}`;
}

/** A VAPID public key (base64url) as the bytes pushManager.subscribe() expects. */
export function vapidKeyToBytes(base64Url: string): Uint8Array<ArrayBuffer> {
  const padded = (base64Url + "=".repeat((4 - (base64Url.length % 4)) % 4))
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  const raw = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}
