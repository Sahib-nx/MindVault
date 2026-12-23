/*
 * MindVault service worker (Phase 8).
 *
 * Cache policy:
 * - Precache the public /offline page, its static /_next assets, and PWA icons.
 * - Cache only same-origin GET requests under /_next/static/, /icons/ and /thumbnails/.
 * - Page navigations are network-only; when offline they fall back to /offline.
 *   Authenticated HTML and RSC payloads are never cached.
 * - Never handle /api/, /auth/, /share/ or cross-origin requests, and never cache
 *   auth tokens, database or AI credentials, private API responses, resources,
 *   notes, highlights, conversations or sensitive settings.
 */
const CACHE_VERSION = "v1";
const CACHE_PREFIX = "mindvault-static-";
const STATIC_CACHE = `${CACHE_PREFIX}${CACHE_VERSION}`;
const OFFLINE_URL = "/offline";
const PRECACHE_URLS = ["/icons/icon-192.png", "/icons/icon-512.png"];
const ALLOWED_STATIC_PREFIXES = ["/_next/static/", "/icons/", "/thumbnails/"];
const PRIVATE_PATH_PREFIXES = ["/api/", "/auth/", "/share/"];

function isAllowedStaticPath(pathname) {
  return ALLOWED_STATIC_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

function isPrivatePath(pathname) {
  return PRIVATE_PATH_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

async function cacheOfflinePage(cache) {
  const response = await fetch(new Request(OFFLINE_URL, { cache: "reload" }));
  if (!response.ok) return;
  const html = await response.clone().text();
  await cache.put(OFFLINE_URL, response);

  const assetUrls = new Set();
  const assetPattern = /\/_next\/static\/[A-Za-z0-9_\-./]+/g;
  let match;
  while ((match = assetPattern.exec(html)) !== null) assetUrls.add(match[0]);
  await Promise.all(
    Array.from(assetUrls).map(async (url) => {
      try {
        const assetResponse = await fetch(new Request(url, { cache: "reload" }));
        if (assetResponse.ok) await cache.put(url, assetResponse);
      } catch {
        // Ignore individual asset failures so installation still succeeds.
      }
    }),
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(STATIC_CACHE);
      await Promise.all(
        PRECACHE_URLS.map(async (url) => {
          try {
            const response = await fetch(new Request(url, { cache: "reload" }));
            if (response.ok) await cache.put(url, response);
          } catch {
            // Icons are optional for the offline fallback.
          }
        }),
      );
      try {
        await cacheOfflinePage(cache);
      } catch {
        // The fetch handler still has an inline offline response fallback.
      }
      if (!self.registration.active) await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== STATIC_CACHE)
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (isPrivatePath(url.pathname)) return;

  if (request.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          return await fetch(request);
        } catch {
          const cache = await caches.open(STATIC_CACHE);
          const offlinePage = await cache.match(OFFLINE_URL);
          if (offlinePage) return offlinePage;
          return new Response(
            '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Offline</title></head><body><main><h1>You are offline</h1><p>MindVault needs an internet connection to load your library. Reconnect and try again.</p></main></body></html>',
            { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } },
          );
        }
      })(),
    );
    return;
  }

  if (!isAllowedStaticPath(url.pathname)) return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(STATIC_CACHE);
      const cached = await cache.match(request);
      if (cached) return cached;
      try {
        const response = await fetch(request);
        if (response && response.ok && response.type === "basic") {
          await cache.put(request, response.clone());
        }
        return response;
      } catch (error) {
        if (cached) return cached;
        throw error;
      }
    })(),
  );
});
