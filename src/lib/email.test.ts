import { describe, expect, it } from "vitest";

import type { DigestPayload } from "./digest";
import {
  buildDigestEmail,
  buildUnsubscribeUrl,
  cleanSubject,
  decideChannels,
  escapeHtml,
  expiryLabel,
  listUnsubscribeHeaders,
  normalizeSiteUrl,
  sampleDigestPayload,
} from "./email";

const TODAY = "2026-12-05";
const TOMORROW = "2026-12-06";
const SITE = "https://foodsense.example";
const UNSUB = `${SITE}/email/unsubscribe?u=abc&t=def`;

describe("decideChannels", () => {
  const base = {
    notifyPush: true,
    notifyEmail: true,
    subscriptionCount: 2,
    hasEmail: true,
    sentPushAt: null,
    sentEmailAt: null,
    pushConfigured: true,
    emailConfigured: true,
  };

  it("sends both channels for a new digest with both on", () => {
    expect(decideChannels(base)).toEqual({ push: { send: true }, email: { send: true } });
  });

  it("keeps the channels independent", () => {
    expect(decideChannels({ ...base, notifyPush: false })).toEqual({
      push: { send: false, reason: "push-disabled" },
      email: { send: true },
    });
    expect(decideChannels({ ...base, notifyEmail: false })).toEqual({
      push: { send: true },
      email: { send: false, reason: "email-disabled" },
    });
    // Email-only user with no push devices.
    expect(decideChannels({ ...base, notifyPush: false, subscriptionCount: 0 }).email).toEqual({ send: true });
  });

  it("on a retry, only sends the channel that hasn't gone out", () => {
    // Push went out on the first try; the email failed.
    const retry = decideChannels({ ...base, sentPushAt: new Date("2026-12-05T23:00:01Z") });
    expect(retry.push).toEqual({ send: false, reason: "already-sent" });
    expect(retry.email).toEqual({ send: true });

    // Email went out; push hadn't been accepted by any device.
    const other = decideChannels({ ...base, sentEmailAt: "2026-12-05T23:00:01Z" });
    expect(other).toEqual({ push: { send: true }, email: { send: false, reason: "already-sent" } });
  });

  it("never resends a sent channel, even if settings or setup changed", () => {
    const sent = { sentPushAt: "2026-12-05T23:00:01Z", sentEmailAt: "2026-12-05T23:00:01Z" };
    expect(decideChannels({ ...base, ...sent })).toEqual({
      push: { send: false, reason: "already-sent" },
      email: { send: false, reason: "already-sent" },
    });
    expect(decideChannels({ ...base, ...sent, notifyPush: false, emailConfigured: false }).email.send).toBe(false);
  });

  it("skips email without a confirmed address or setup, and push without devices or keys", () => {
    expect(decideChannels({ ...base, hasEmail: false }).email).toEqual({ send: false, reason: "no-address" });
    expect(decideChannels({ ...base, emailConfigured: false }).email).toEqual({
      send: false,
      reason: "not-configured",
    });
    expect(decideChannels({ ...base, subscriptionCount: 0 }).push).toEqual({
      send: false,
      reason: "no-subscriptions",
    });
    expect(decideChannels({ ...base, pushConfigured: false }).push).toEqual({
      send: false,
      reason: "not-configured",
    });
  });
});

describe("escaping and links", () => {
  it("escapes HTML", () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
  });

  it("keeps subjects on one line", () => {
    expect(cleanSubject("Milk\r\nBcc: evil@example.com")).toBe("Milk Bcc: evil@example.com");
  });

  it("normalizes the site URL", () => {
    expect(normalizeSiteUrl("https://foodsense.example/")).toBe(SITE);
    expect(normalizeSiteUrl("foodsense.example")).toBe(SITE);
    expect(normalizeSiteUrl("")).toBeNull();
    expect(normalizeSiteUrl(undefined)).toBeNull();
    expect(normalizeSiteUrl("javascript:alert(1)")).toBeNull();
  });

  it("builds the unsubscribe link and one-click headers", () => {
    const url = buildUnsubscribeUrl(SITE, "user-1", "tok_en-1");
    expect(url).toBe(`${SITE}/email/unsubscribe?u=user-1&t=tok_en-1`);
    expect(listUnsubscribeHeaders(url)).toEqual({
      "List-Unsubscribe": `<${url}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });
  });

  it("labels expiry days", () => {
    expect(expiryLabel(TODAY, TODAY)).toBe("Expires today");
    expect(expiryLabel(TOMORROW, TODAY)).toBe("Expires tomorrow");
    expect(expiryLabel("2026-12-08", TODAY)).toBe("Expires Tue, Dec 8");
  });
});

describe("buildDigestEmail", () => {
  const one: DigestPayload = {
    households: [
      {
        id: "h1",
        name: "Home",
        items: [
          { name: "Milk", location: "fridge", expiryDate: TODAY },
          { name: "Spinach", location: "fridge", expiryDate: TOMORROW },
          { name: "Bread", location: "pantry", expiryDate: TOMORROW },
        ],
      },
    ],
  };
  const options = { siteUrl: SITE, unsubscribeUrl: UNSUB, displayName: "Sam", today: TODAY };

  it("reuses the push text as the subject", () => {
    expect(buildDigestEmail(one, options).subject).toBe("3 items expire soon: Milk, Bread and 1 more");
  });

  it("lists items with location and day, links and footer, in HTML and text", () => {
    const { html, text } = buildDigestEmail(one, options);
    for (const part of [html, text]) {
      expect(part).toContain("Hi Sam,");
      expect(part).toContain("Milk");
      expect(part).toContain("Fridge");
      expect(part).toContain("Pantry");
      expect(part).toContain("Expires today");
      expect(part).toContain("Expires tomorrow");
      expect(part).toContain("See what to cook");
      expect(part).toContain(`${SITE}/recipes`);
      expect(part).toContain("Open your inventory");
      expect(part).toContain("You get this because you turned on daily emails in FoodSense settings");
      expect(part).toContain(`${SITE}/settings`);
    }
    expect(html).toContain(`${SITE}/inventory?view=expiring`);
    expect(html).toContain(escapeHtml(UNSUB));
    expect(text).toContain(`Unsubscribe: ${UNSUB}`);
    // One household: no household heading.
    expect(text).not.toContain("Home:");
    expect(html).not.toContain(">Home<");
  });

  it("shows household headings only with more than one household", () => {
    const two: DigestPayload = {
      households: [
        ...one.households,
        { id: "h2", name: "Cabin", items: [{ name: "Eggs", location: "fridge", expiryDate: TODAY }] },
      ],
    };
    const { html, text } = buildDigestEmail(two, options);
    expect(text).toContain("Home:");
    expect(text).toContain("Cabin:");
    expect(html).toContain(">Cabin<");
  });

  it("escapes every user-provided value in the HTML", () => {
    const evil: DigestPayload = {
      households: [
        { id: "h1", name: "<b>Home</b>", items: [{ name: "<script>alert(1)</script>", location: "fridge", expiryDate: TODAY }] },
        { id: "h2", name: "Cabin", items: [{ name: `"quoted" & 'single'`, location: "pantry", expiryDate: TODAY }] },
      ],
    };
    const { html, subject } = buildDigestEmail(evil, { ...options, displayName: `<img src=x onerror=alert(1)>` });
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<b>Home</b>");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("&lt;b&gt;Home&lt;/b&gt;");
    expect(html).toContain("&quot;quoted&quot; &amp; &#39;single&#39;");
    expect(html).toContain("Hi &lt;img src=x onerror=alert(1)&gt;,");
    // The subject is plain text (not HTML), but never multi-line.
    expect(subject).not.toMatch(/[\r\n]/);
  });

  it("greets without a name and marks test emails", () => {
    const { subject, html, text } = buildDigestEmail(sampleDigestPayload(TODAY), {
      ...options,
      displayName: "  ",
      test: true,
    });
    expect(subject.startsWith("[Test] 3 items expire soon")).toBe(true);
    expect(text).toContain("Hi,");
    expect(html).toContain("This is a test email");
  });
});
