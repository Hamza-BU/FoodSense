import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  images: {
    // Product photos from Open Food Facts (barcode lookups). Only this host:
    // src/lib/open-food-facts.ts drops image URLs from anywhere else.
    remotePatterns: [{ protocol: "https", hostname: "images.openfoodfacts.org" }],
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

// Phone testing through a Cloudflare quick tunnel (https://<random>.trycloudflare.com
// → localhost:3000). DEVELOPMENT SERVER ONLY: `next build` / production never
// get these, so nothing is loosened there.
// - allowedDevOrigins: lets the tunnel load dev assets and hot reload.
// - serverActions.allowedOrigins: accepts Server Actions posted from the
//   tunnel's origin if the forwarded host differs from it.
const TUNNEL_HOSTS = ["*.trycloudflare.com"];

export default function config(phase: string): NextConfig {
  if (phase !== PHASE_DEVELOPMENT_SERVER) return nextConfig;
  return {
    ...nextConfig,
    allowedDevOrigins: TUNNEL_HOSTS,
    experimental: {
      ...nextConfig.experimental,
      serverActions: { allowedOrigins: TUNNEL_HOSTS },
    },
  };
}
