import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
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

export default nextConfig;
