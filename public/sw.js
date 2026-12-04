const CACHE_PREFIX = "pocket-media-processor";
const CACHE_NAME = "__CACHE_NAME__";
const PRECACHE_URLS = __PRECACHE_MANIFEST__;

async function precache() {
  const cache = await caches.open(CACHE_NAME);
  await cache.addAll(PRECACHE_URLS);
}

async function removeObsoleteCaches() {
  const cacheNames = await caches.keys();
  await Promise.all(
    cacheNames
      .filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
      .map((name) => caches.delete(name)),
  );
}

async function networkFirstNavigation(request) {
  try {
    return await fetch(request);
  } catch {
    const fallback = await caches.match("/index.html");
    if (fallback) {
      return fallback;
    }
    return new Response("Offline", {
      status: 503,
      statusText: "Offline",
    });
  }
}

async function cacheFirstAsset(request) {
  const requestUrl = new URL(request.url);
  if (!PRECACHE_URLS.includes(requestUrl.pathname)) {
    return fetch(request);
  }

  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  if (cached) {
    return cached;
  }
  return fetch(request);
}

if (typeof self !== "undefined") {
  self.addEventListener("install", (event) => {
    event.waitUntil(precache().then(() => self.skipWaiting()));
  });

  self.addEventListener("activate", (event) => {
    event.waitUntil(removeObsoleteCaches().then(() => self.clients.claim()));
  });

  self.addEventListener("fetch", (event) => {
    const request = event.request;
    if (request.method !== "GET") {
      return;
    }

    const requestUrl = new URL(request.url);
    if (requestUrl.origin !== self.location.origin) {
      return;
    }

    if (request.mode === "navigate") {
      event.respondWith(networkFirstNavigation(request));
      return;
    }

    event.respondWith(cacheFirstAsset(request));
  });
}
