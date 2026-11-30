import { describe, expect, it } from "vitest";

import { loginErrorMessage, originFrom, safeNextPath } from "./urls";

describe("safeNextPath", () => {
  it("keeps relative paths on this site, with query and hash", () => {
    expect(safeNextPath("/inventory")).toBe("/inventory");
    expect(safeNextPath("/inventory?view=location&q=milk")).toBe(
      "/inventory?view=location&q=milk",
    );
    expect(safeNextPath("/household#members")).toBe("/household#members");
  });

  it("falls back to /inventory when missing or empty", () => {
    expect(safeNextPath(null)).toBe("/inventory");
    expect(safeNextPath(undefined)).toBe("/inventory");
    expect(safeNextPath("")).toBe("/inventory");
  });

  it("rejects absolute and protocol-relative URLs", () => {
    expect(safeNextPath("https://evil.com")).toBe("/inventory");
    expect(safeNextPath("http://evil.com/inventory")).toBe("/inventory");
    expect(safeNextPath("//evil.com")).toBe("/inventory");
    expect(safeNextPath("//evil.com/inventory")).toBe("/inventory");
    expect(safeNextPath("javascript:alert(1)")).toBe("/inventory");
    expect(safeNextPath("inventory")).toBe("/inventory");
  });

  it("rejects backslash and control-character tricks", () => {
    expect(safeNextPath("/\\evil.com")).toBe("/inventory");
    expect(safeNextPath("/\\/evil.com")).toBe("/inventory");
    expect(safeNextPath("/\t/evil.com")).toBe("/inventory");
    expect(safeNextPath("/\n/evil.com")).toBe("/inventory");
  });

  it("normalises dot segments but stays on the site", () => {
    expect(safeNextPath("/../../etc")).toBe("/etc");
    expect(safeNextPath("/a/./b/../c")).toBe("/a/c");
  });

  it("uses a custom fallback", () => {
    expect(safeNextPath("//evil.com", "/onboarding")).toBe("/onboarding");
  });
});

describe("originFrom", () => {
  it("prefers NEXT_PUBLIC_SITE_URL, adding https:// and dropping any path", () => {
    expect(originFrom({ siteUrl: "https://foodsense.app/", host: "x" })).toBe(
      "https://foodsense.app",
    );
    expect(originFrom({ siteUrl: "foodsense.vercel.app" })).toBe("https://foodsense.vercel.app");
    expect(originFrom({ siteUrl: "http://localhost:3000/some/path" })).toBe(
      "http://localhost:3000",
    );
  });

  it("uses the forwarded host and proto behind a proxy (Vercel)", () => {
    expect(
      originFrom({
        forwardedHost: "foodsense-git-main.vercel.app",
        forwardedProto: "https",
        host: "internal:3000",
      }),
    ).toBe("https://foodsense-git-main.vercel.app");
    expect(originFrom({ forwardedHost: "a.example, b.example", forwardedProto: "https,http" })).toBe(
      "https://a.example",
    );
  });

  it("uses http only for localhost", () => {
    expect(originFrom({ host: "localhost:3000" })).toBe("http://localhost:3000");
    expect(originFrom({ host: "127.0.0.1:3000" })).toBe("http://127.0.0.1:3000");
    expect(originFrom({ host: "foodsense.app" })).toBe("https://foodsense.app");
    expect(originFrom({ host: "foodsense.app", forwardedProto: "gopher" })).toBe(
      "https://foodsense.app",
    );
  });

  it("returns null without a usable host", () => {
    expect(originFrom({})).toBeNull();
    expect(originFrom({ host: "evil.com/path" })).toBeNull();
    expect(originFrom({ host: "user@evil.com" })).toBeNull();
  });
});

describe("loginErrorMessage", () => {
  it("maps known codes and ignores everything else", () => {
    expect(loginErrorMessage("oauth")).toBe("Google sign-in didn't work. Please try again.");
    expect(loginErrorMessage("<script>")).toBeNull();
    expect(loginErrorMessage("toString")).toBeNull();
    expect(loginErrorMessage(null)).toBeNull();
  });
});
