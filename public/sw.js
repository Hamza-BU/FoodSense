/*
 * FoodSense service worker. Registered ONLY in production builds by
 * src/components/service-worker-registrar.tsx (never under `npm run dev`).
 *
 * Caching rules (see "PWA" in CLAUDE.md):
 * - Static assets (/_next/static/*, /icons/*, favicon/app icons, fonts):
 *   cache-first. Their contents never change under the same URL (Next hashes
 *   its files; bump VERSION after changing the icons).
 * - Page navigations: network-first. The page itself is NEVER stored (pages
 *   hold personal data); when the network fails we show the pre-cached
 *   /offline page instead.
 * - NEVER cached, not even touched (the browser handles them as if there were
 *   no service worker): anything that isn't GET (server actions are POSTs),
 *   other origins (Supabase, Open Food Facts), /api/* (including
 *   /api/inngest), /auth/*, server-action and RSC requests (the client
 *   router's page data).
 *
 * Personal data must never end up in a cache. When in doubt, don't cache.
 */

// Bump to roll out a new cache (old caches are deleted on activate).
const VERSION = "v1";
const CACHE_PREFIX = "foodsense-";
const STATIC_CACHE = `${CACHE_PREFIX}static-${VERSION}`;
const OFFLINE_CACHE = `${CACHE_PREFIX}offline-${VERSION}`;
const CURRENT_CACHES = [STATIC_CACHE, OFFLINE_CACHE];

const OFFLINE_URL = "/offline";
/** Oldest static entries are removed beyond this (old deploys' hashed files). */
const MAX_STATIC_ENTRIES = 300;

// ---------------------------------------------------------------------------
// Lifecycle

self.addEventListener("install", (event) => {
  event.waitUntil(precacheOfflinePage());
  // No skipWaiting() here: an updated worker waits until the user taps
  // "Reload" in the "A new version is available" toast (message below).
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((name) => name.startsWith(CACHE_PREFIX) && !CURRENT_CACHES.includes(name))
          .map((name) => caches.delete(name)),
      );
      if (self.registration.navigationPreload) {
        await self.registration.navigationPreload.enable();
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

/**
 * Caches /offline and the static files it needs (CSS, JS, fonts), so it can
 * render with no connection. Fetched without cookies: no session, nothing
 * personal.
 */
async function precacheOfflinePage() {
  const response = await fetch(OFFLINE_URL, { cache: "reload", credentials: "omit" });
  if (!response.ok) throw new Error(`Couldn't fetch ${OFFLINE_URL}: ${response.status}`);
  const html = await response.clone().text();

  const offlineCache = await caches.open(OFFLINE_CACHE);
  await offlineCache.put(OFFLINE_URL, response);

  const assets = [...new Set(html.match(/\/_next\/static\/[^"'\s)\\]+/g) || [])];
  const staticCache = await caches.open(STATIC_CACHE);
  // One missing asset shouldn't fail the install.
  await Promise.all(assets.map((asset) => staticCache.add(asset).catch(() => undefined)));
}

// ---------------------------------------------------------------------------
// Fetch

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (isNeverCached(request, url)) return;

  if (request.mode === "navigate") {
    event.respondWith(networkFirstNavigation(event));
    return;
  }
  if (isStaticAsset(url)) {
    event.respondWith(cacheFirst(event, request));
  }
  // Anything else: no respondWith, so the browser fetches it normally.
});

/** Requests the service worker must leave alone: never cached, no fallback. */
function isNeverCached(request, url) {
  const path = url.pathname;
  return (
    path.startsWith("/api/") || // API routes, including /api/inngest
    path === "/auth" ||
    path.startsWith("/auth/") || // OAuth callback, logout
    request.headers.has("Next-Action") || // server actions
    request.headers.has("RSC") || // client router page data (personal)
    url.searchParams.has("_rsc")
  );
}

function isStaticAsset(url) {
  const path = url.pathname;
  return (
    path.startsWith("/_next/static/") ||
    path.startsWith("/icons/") ||
    path === "/favicon.ico" ||
    path === "/icon.svg" ||
    path === "/apple-icon.png" ||
    /\.(?:woff2?|ttf|otf)$/.test(path)
  );
}

/** Network-first for pages. Pages are never stored; offline → /offline. */
async function networkFirstNavigation(event) {
  try {
    const preloaded = await event.preloadResponse;
    if (preloaded) return preloaded;
    return await fetch(event.request);
  } catch {
    const offline = await caches.match(OFFLINE_URL, { cacheName: OFFLINE_CACHE });
    return offline || Response.error();
  }
}

/** Cache-first for static files. Only complete, same-origin 200s are stored. */
async function cacheFirst(event, request) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;

  const response = await fetch(request);
  if (response.ok && response.status === 200 && response.type === "basic") {
    event.waitUntil(
      cache.put(request, response.clone()).then(() => trimCache(cache, MAX_STATIC_ENTRIES)),
    );
  }
  return response;
}

async function trimCache(cache, maxEntries) {
  const keys = await cache.keys();
  // keys() is in insertion order: delete the oldest.
  await Promise.all(keys.slice(0, Math.max(0, keys.length - maxEntries)).map((k) => cache.delete(k)));
}

// ---------------------------------------------------------------------------
// PUSH NOTIFICATIONS (next step)
//
// Add the "push" and "notificationclick" handlers here, e.g.:
//
//   self.addEventListener("push", (event) => { ... showNotification(...) ... });
//   self.addEventListener("notificationclick", (event) => { ... open /inventory ... });
//
// The text must come from buildDigestMessage() (src/lib/digest.ts), sent in
// the push payload by the server. Don't cache anything from push payloads.
// ---------------------------------------------------------------------------
