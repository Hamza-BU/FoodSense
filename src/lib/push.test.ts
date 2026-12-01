import { describe, expect, it } from "vitest";

import type { DigestPayload } from "./digest";
import {
  ALERT_HOURS,
  buildDigestPushPayload,
  formatHour,
  isGoneSubscriptionStatus,
  shouldSendPush,
  vapidKeyToBytes,
} from "./push";

const payload = (names: string[], householdNames = ["Home"]): DigestPayload => ({
  households: householdNames.map((name, h) => ({
    id: `h${h}`,
    name,
    items: names.map((itemName, i) => ({
      name: itemName,
      location: "fridge" as const,
      expiryDate: `2026-12-0${1 + (i % 2)}`,
    })),
  })),
});

describe("buildDigestPushPayload", () => {
  it("uses the digest message, the expiring view and the replace-don't-stack tag", () => {
    expect(buildDigestPushPayload({ payload: payload(["Milk", "Spinach", "Eggs"]) })).toEqual({
      title: "FoodSense",
      body: "3 items expire soon: Eggs, Milk and 1 more",
      url: "/inventory?view=expiring",
      tag: "expiry-digest",
    });
  });

  it("handles one item", () => {
    expect(buildDigestPushPayload({ payload: payload(["Milk"]) }).body).toBe(
      "1 item expires soon: Milk",
    );
  });

  it("counts items from every household", () => {
    expect(
      buildDigestPushPayload({ payload: payload(["Milk"], ["Home", "Office"]) }).body,
    ).toBe("2 items expire soon: Milk and Milk");
  });

  it("is JSON-serializable (it's sent as the push body)", () => {
    const built = buildDigestPushPayload({ payload: payload(["Milk"]) });
    expect(JSON.parse(JSON.stringify(built))).toEqual(built);
  });
});

describe("shouldSendPush", () => {
  it("skips users who turned push off, even with subscriptions", () => {
    expect(shouldSendPush({ notifyPush: false, subscriptionCount: 2 })).toEqual({
      send: false,
      reason: "push-disabled",
    });
  });

  it("skips users with no subscribed devices", () => {
    expect(shouldSendPush({ notifyPush: true, subscriptionCount: 0 })).toEqual({
      send: false,
      reason: "no-subscriptions",
    });
  });

  it("sends when push is on and there's at least one device", () => {
    expect(shouldSendPush({ notifyPush: true, subscriptionCount: 1 })).toEqual({ send: true });
    expect(shouldSendPush({ notifyPush: true, subscriptionCount: 3 })).toEqual({ send: true });
  });
});

describe("isGoneSubscriptionStatus", () => {
  it("only 404 and 410 mean the subscription is gone", () => {
    expect(isGoneSubscriptionStatus(404)).toBe(true);
    expect(isGoneSubscriptionStatus(410)).toBe(true);
    expect(isGoneSubscriptionStatus(429)).toBe(false);
    expect(isGoneSubscriptionStatus(500)).toBe(false);
    expect(isGoneSubscriptionStatus(undefined)).toBe(false);
  });
});

describe("alert hours", () => {
  it("offers 7 AM to 10 PM", () => {
    expect(ALERT_HOURS[0]).toBe(7);
    expect(ALERT_HOURS.at(-1)).toBe(22);
    expect(ALERT_HOURS.map(formatHour)).toContain("6 PM");
  });

  it("formats hours", () => {
    expect(formatHour(0)).toBe("12 AM");
    expect(formatHour(7)).toBe("7 AM");
    expect(formatHour(12)).toBe("12 PM");
    expect(formatHour(22)).toBe("10 PM");
  });
});

describe("vapidKeyToBytes", () => {
  it("decodes base64url", () => {
    expect([...vapidKeyToBytes("AQID_-8")]).toEqual([1, 2, 3, 255, 239]);
  });
});
