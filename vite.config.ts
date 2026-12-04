import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { defineConfig, type Plugin } from "vite";

const CACHE_PREFIX = "pocket-media-processor";

function normalizeBasePath(basePath: string): string {
  const withLeadingSlash = basePath.startsWith("/") ? basePath : `/${basePath}`;
  return withLeadingSlash.endsWith("/") ? withLeadingSlash : `${withLeadingSlash}/`;
}

export function getPrecacheEntries(distDir: string, basePath = "/"): string[] {
  if (!existsSync(distDir)) {
    return [];
  }

  const normalizedBase = normalizeBasePath(basePath);
  const entries = new Set<string>([
    `${normalizedBase}index.html`,
    `${normalizedBase}manifest.webmanifest`,
  ]);

  function visit(directory: string): void {
    for (const name of readdirSync(directory, { withFileTypes: true })) {
      const absolutePath = join(directory, name.name);
      if (name.isDirectory()) {
        visit(absolutePath);
      } else {
        const relativePath = absolutePath
          .replace(distDir, "")
          .replace(/\\/g, "/")
          .replace(/^\/+/, "");
        entries.add(`${normalizedBase}${relativePath}`);
      }
    }
  }

  visit(distDir);
  entries.delete(`${normalizedBase}sw.js`);
  return [...entries].sort();
}

function createCacheName(entries: string[], distDir: string, basePath: string): string {
  const hash = createHash("sha256");
  for (const entry of entries) {
    hash.update(entry);
    const relativePath = entry.slice(basePath.length).replace(/^\/+/, "");
    const filePath = join(distDir, relativePath);
    if (existsSync(filePath)) {
      hash.update(readFileSync(filePath));
    }
  }
  return `${CACHE_PREFIX}-${hash.digest("hex").slice(0, 12)}`;
}

function serviceWorkerPlugin(): Plugin {
  return {
    name: "versioned-app-shell",
    closeBundle: {
      order: "post",
      handler() {
        const distDir = join(process.cwd(), "dist");
        const basePath = normalizeBasePath(process.env.VITE_BASE_PATH ?? "/");
        const entries = getPrecacheEntries(distDir, basePath);
        const cacheName = createCacheName(entries, distDir, basePath);
        const sourcePath = join(distDir, "sw.js");
        if (!existsSync(sourcePath)) {
          throw new Error("Built service worker not found.");
        }

        const source = readFileSync(sourcePath, "utf8")
          .replace("__CACHE_NAME__", cacheName)
          .replace("__PRECACHE_MANIFEST__", JSON.stringify(entries))
          .replaceAll("__BASE_PATH__", basePath);
        writeFileSync(sourcePath, source);
      },
    },
  };
}

export default defineConfig({
  base: process.env.VITE_BASE_PATH ?? "/",
  plugins: [serviceWorkerPlugin()],
});
