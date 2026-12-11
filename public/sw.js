const CACHE_PREFIX = "snapshift";
const CACHE_NAME = "__CACHE_NAME__";
const PRECACHE_URLS = __PRECACHE_MANIFEST__;
const BASE_PATH = "__BASE_PATH__";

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
  const requestUrl = new URL(request.url);
  const normalizedBasePath = BASE_PATH.endsWith("/") ? BASE_PATH.slice(0, -1) : BASE_PATH;
  const isAppShellNavigation =
    requestUrl.pathname === BASE_PATH ||
    requestUrl.pathname === normalizedBasePath ||
    requestUrl.pathname.startsWith(`${BASE_PATH}session/`);

  if (isAppShellNavigation) {
    const cache = await caches.open(CACHE_NAME);
    const appShell = await cache.match(`${BASE_PATH}index.html`);
    if (appShell) {
      return appShell;
    }
  }

  try {
    const response = await fetch(request);
    if (response.status !== 404) {
      return response;
    }
  } catch {
  }

  const cache = await caches.open(CACHE_NAME);
  const fallback = await cache.match(`${BASE_PATH}index.html`);
  if (fallback) {
    return fallback;
  }
  return new Response("Offline", {
    status: 503,
    statusText: "Offline",
  });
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

function openMediaDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("pocket-media-editor", 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains("media-sessions")) {
        request.result.createObjectStore("media-sessions", { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function persistSharedMedia(file) {
  const database = await openMediaDatabase();
  const id = crypto.randomUUID();
  const record = {
    id,
    blob: file,
    name: file.name,
    type: file.type,
    size: file.size,
    lastModified: file.lastModified,
    createdAt: Date.now(),
  };

  await new Promise((resolve, reject) => {
    const transaction = database.transaction("media-sessions", "readwrite");
    const store = transaction.objectStore("media-sessions");
    const putRequest = store.put(record);
    putRequest.onerror = () => reject(putRequest.error);
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });

  try {
    await new Promise((resolve, reject) => {
      const transaction = database.transaction("media-sessions", "readwrite");
      const store = transaction.objectStore("media-sessions");
      const keysRequest = store.getAllKeys();
      keysRequest.onerror = () => reject(keysRequest.error);
      keysRequest.onsuccess = () => {
        for (const key of keysRequest.result) {
          if (key !== id) {
            store.delete(key);
          }
        }
      };
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
    });
  } catch {
    // The active import is already persisted; abandoned cleanup can run later.
  }

  database.close();
  return id;
}

async function handleSharePost(request) {
  let formData;
  try {
    formData = await request.formData();
  } catch {
    return new Response("The shared media could not be read.", { status: 400 });
  }

  let media = formData.get("media");
  if (!(media instanceof File)) {
    for (const value of formData.values()) {
      if (value instanceof File) {
        media = value;
        break;
      }
    }
  }
  if (!(media instanceof File)) {
    return new Response("No media file was shared.", { status: 400 });
  }
  if (media.size === 0) {
    return new Response("The shared file is empty.", { status: 400 });
  }
  if (!/^image\/|^video\//.test(media.type)) {
    return new Response("Only photo or video files are supported.", { status: 415 });
  }

  try {
    const id = await persistSharedMedia(media);
    return Response.redirect(
      new URL(`${BASE_PATH}session/${id}`, self.location.origin),
      303,
    );
  } catch (error) {
    const status =
      error && (error.name === "QuotaExceededError" || error.code === 22) ? 507 : 500;
    const message =
      status === 507
        ? "Device storage is full. Free some storage and try again."
        : "The shared file could not be saved.";
    return new Response(message, { status });
  }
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
    const requestUrl = new URL(request.url);

    if (
      request.method === "POST" &&
      requestUrl.origin === self.location.origin &&
      requestUrl.pathname === `${BASE_PATH}share`
    ) {
      event.respondWith(handleSharePost(request));
      return;
    }

    if (request.method !== "GET") {
      return;
    }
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
