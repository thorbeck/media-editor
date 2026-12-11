import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createContext, Script } from "node:vm";
import { afterEach, describe, expect, test } from "vitest";
import { getPrecacheEntries } from "../../vite.config";

const temporaryDirectories: string[] = [];
const BASE_PATH = "/media-editor/";
const CACHE_NAME = "snapshift-test-cache";

type CacheInput = string | { url: string };
type FetchRequest = { method: string; url: string; mode?: string; formData?: () => Promise<FormData> };
type FetchHandler = (event: {
  request: FetchRequest;
  respondWith: (response: Promise<Response> | Response) => void;
}) => void;

function resolveCacheKey(input: CacheInput): string {
  if (typeof input === "string") {
    return input.startsWith("http") ? new URL(input).pathname : input;
  }
  return new URL(input.url).pathname;
}

function createMockCacheStorage(initialEntries: Record<string, Response>) {
  const entries = new Map<string, Response>(Object.entries(initialEntries));
  const cache = {
    async addAll(urls: string[]): Promise<void> {
      for (const url of urls) {
        if (!entries.has(url)) {
          entries.set(url, new Response(url));
        }
      }
    },
    async match(input: CacheInput): Promise<Response | undefined> {
      return entries.get(resolveCacheKey(input));
    },
  };

  return {
    entries,
    storage: {
      async open(name: string) {
        if (name !== CACHE_NAME) {
          throw new Error(`Unexpected cache name: ${name}`);
        }
        return cache;
      },
      async keys(): Promise<string[]> {
        return [CACHE_NAME];
      },
      async delete(): Promise<boolean> {
        return true;
      },
      async match(input: CacheInput): Promise<Response | undefined> {
        return cache.match(input);
      },
    },
  };
}

function createMockIndexedDb() {
  const records = new Map<string, { id: string }>();

  function createTransaction(): {
    objectStore: () => {
      put: (record: { id: string }) => { error: null; onerror: null | (() => void) };
      getAllKeys: () => {
        error: null;
        result: string[];
        onerror: null | (() => void);
        onsuccess: null | (() => void);
      };
      delete: (key: string) => void;
    };
    oncomplete: null | (() => void);
    onabort: null | (() => void);
    error: null;
  } {
    const transaction = {
      objectStore: () => ({
        put: (record: { id: string }) => {
          records.set(record.id, record);
          return {
            error: null,
            onerror: null,
          };
        },
        getAllKeys: () => {
          const request = {
            error: null,
            result: [...records.keys()],
            onerror: null as null | (() => void),
            onsuccess: null as null | (() => void),
          };
          queueMicrotask(() => {
            request.onsuccess?.();
          });
          return request;
        },
        delete: (key: string) => {
          records.delete(key);
        },
      }),
      oncomplete: null as null | (() => void),
      onabort: null as null | (() => void),
      error: null,
    };
    queueMicrotask(() => {
      transaction.oncomplete?.();
    });
    return transaction;
  }

  return {
    records,
    indexedDB: {
      open: () => {
        const request = {
          result: null as null | {
            objectStoreNames: { contains: () => boolean };
            createObjectStore: () => void;
            transaction: () => ReturnType<typeof createTransaction>;
            close: () => void;
          },
          error: null as null,
          onupgradeneeded: null as null | (() => void),
          onsuccess: null as null | (() => void),
          onerror: null as null | (() => void),
        };
        queueMicrotask(() => {
          request.result = {
            objectStoreNames: { contains: () => true },
            createObjectStore: () => {},
            transaction: () => createTransaction(),
            close: () => {},
          };
          request.onupgradeneeded?.();
          request.onsuccess?.();
        });
        return request;
      },
    },
  };
}

function createServiceWorkerRuntime(options?: {
  precacheEntries?: string[];
  cacheEntries?: Record<string, Response>;
}) {
  const listeners = new Map<string, FetchHandler>();
  const fetchCalls: string[] = [];
  const cacheStorage = createMockCacheStorage(options?.cacheEntries ?? {});
  const indexedDb = createMockIndexedDb();
  const serviceWorkerSource = readFileSync(join(process.cwd(), "public", "sw.js"), "utf8")
    .replace("__CACHE_NAME__", CACHE_NAME)
    .replace(
      "__PRECACHE_MANIFEST__",
      JSON.stringify(options?.precacheEntries ?? [`${BASE_PATH}index.html`]),
    )
    .replaceAll("__BASE_PATH__", BASE_PATH);

  const context = createContext({
    URL,
    Response,
    File,
    FormData,
    crypto: { randomUUID: () => "session-from-share" },
    indexedDB: indexedDb.indexedDB,
    caches: cacheStorage.storage,
    fetch: async (request: CacheInput) => {
      fetchCalls.push(typeof request === "string" ? request : request.url);
      return new Response("network response", { status: 200 });
    },
    self: {
      location: { origin: "https://app.snapshift.test" },
      skipWaiting: async () => {},
      clients: { claim: async () => {} },
      addEventListener: (
        eventName: string,
        listener: (event: {
          request: FetchRequest;
          respondWith: (response: Promise<Response> | Response) => void;
        }) => void,
      ) => {
        if (eventName === "fetch") {
          listeners.set(eventName, listener);
        }
      },
    },
  });

  new Script(serviceWorkerSource).runInContext(context);

  return {
    fetchCalls,
    records: indexedDb.records,
    async dispatch(request: FetchRequest): Promise<Response> {
      const fetchHandler = listeners.get("fetch");
      if (!fetchHandler) {
        throw new Error("Service worker fetch handler was not registered.");
      }

      let responsePromise: Promise<Response> | undefined;
      fetchHandler({
        request,
        respondWith: (response) => {
          responsePromise = Promise.resolve(response);
        },
      });

      if (!responsePromise) {
        throw new Error("Service worker did not handle the request.");
      }
      return responsePromise;
    },
  };
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("PWA build", () => {
  test("selects app shell and built assets for precaching", () => {
    const distDir = mkdtempSync(join(tmpdir(), "media-editor-dist-"));
    temporaryDirectories.push(distDir);
    mkdirSync(join(distDir, "assets"));
    writeFileSync(join(distDir, "index.html"), "<main></main>");
    writeFileSync(join(distDir, "manifest.webmanifest"), "{}");
    writeFileSync(join(distDir, "sw.js"), "service worker");
    writeFileSync(join(distDir, "assets", "app.js"), "console.log()");

    expect(getPrecacheEntries(distDir)).toEqual([
      "/assets/app.js",
      "/index.html",
      "/manifest.webmanifest",
    ]);
  });

  test("prefixes app shell and built assets with the GitHub Pages base", () => {
    const distDir = mkdtempSync(join(tmpdir(), "media-editor-dist-base-"));
    temporaryDirectories.push(distDir);
    mkdirSync(join(distDir, "assets"));
    writeFileSync(join(distDir, "index.html"), "<main></main>");
    writeFileSync(join(distDir, "manifest.webmanifest"), "{}");
    writeFileSync(join(distDir, "sw.js"), "service worker");
    writeFileSync(join(distDir, "assets", "app.js"), "console.log()");

    expect(getPrecacheEntries(distDir, "/media-editor/")).toEqual([
      "/media-editor/assets/app.js",
      "/media-editor/index.html",
      "/media-editor/manifest.webmanifest",
    ]);
  });

  test("uses relative standalone manifest metadata", () => {
    const manifest = JSON.parse(
      readFileSync(join(process.cwd(), "public", "manifest.webmanifest"), "utf8"),
    ) as {
      name: string;
      start_url: string;
      scope: string;
      display: string;
      share_target: {
        action: string;
        method: string;
        enctype: string;
        params: {
          files: { name: string; accept: string[] };
        };
      };
      icons: Array<{ src: string; sizes: string; type: string; purpose?: string }>;
    };

    expect(manifest.name).toBe("snapshift");
    expect(manifest.start_url).toBe("./");
    expect(manifest.scope).toBe("./");
    expect(manifest.display).toBe("standalone");
    expect(manifest.share_target).toEqual({
      action: "./share",
      method: "POST",
      enctype: "multipart/form-data",
      params: {
        files: {
          name: "media",
          accept: ["image/*", "video/*"],
        },
      },
    });
    expect(manifest.icons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          src: "./icons/snapshift.svg",
          sizes: "any",
          type: "image/svg+xml",
          purpose: "any",
        }),
        expect.objectContaining({
          src: "./icons/snapshift-pwa.svg",
          sizes: "any",
          type: "image/svg+xml",
          purpose: "maskable",
        }),
      ]),
    );

    const regularIcon = readFileSync(join(process.cwd(), "public", "icons", "snapshift.svg"), "utf8");
    expect(regularIcon).toContain('width="128" height="128"');
    expect(regularIcon).toContain("translate(64 64) scale(1.72) translate(-64 -64)");

    const maskableIcon = readFileSync(
      join(process.cwd(), "public", "icons", "snapshift-pwa.svg"),
      "utf8",
    );
    expect(maskableIcon).toContain('<rect width="128" height="128" fill="#17151d"/>');
    expect(maskableIcon).toContain('width="128" height="128"');
    expect(maskableIcon).toContain("translate(64 64) scale(1.4) translate(-64 -64)");
  });

  test("handles an in-scope multipart share POST and redirects to a session URL", async () => {
    const runtime = createServiceWorkerRuntime();
    const formData = new FormData();
    formData.set("media", new File(["shared-photo"], "photo.jpg", { type: "image/jpeg" }));

    const response = await runtime.dispatch({
      method: "POST",
      url: "https://app.snapshift.test/media-editor/share",
      formData: async () => formData,
    });

    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(
      "https://app.snapshift.test/media-editor/session/session-from-share",
    );
    expect([...runtime.records.keys()]).toEqual(["session-from-share"]);
  });

  test("serves session navigation and stylesheet from the active app-shell cache", async () => {
    const runtime = createServiceWorkerRuntime({
      precacheEntries: [`${BASE_PATH}index.html`, `${BASE_PATH}assets/index.css`],
      cacheEntries: {
        [`${BASE_PATH}index.html`]: new Response("<!doctype html><body class='app-shell'></body>", {
          headers: { "content-type": "text/html" },
        }),
        [`${BASE_PATH}assets/index.css`]: new Response(".app-shell{color:#fff}", {
          headers: { "content-type": "text/css" },
        }),
      },
    });

    const sessionNavigationResponse = await runtime.dispatch({
      method: "GET",
      mode: "navigate",
      url: "https://app.snapshift.test/media-editor/session/abc123",
    });
    const stylesheetResponse = await runtime.dispatch({
      method: "GET",
      mode: "same-origin",
      url: "https://app.snapshift.test/media-editor/assets/index.css",
    });

    expect(await sessionNavigationResponse.text()).toContain("app-shell");
    expect(stylesheetResponse.headers.get("content-type")).toBe("text/css");
    expect(await stylesheetResponse.text()).toContain(".app-shell");
    expect(runtime.fetchCalls).toEqual([]);
  });
});
