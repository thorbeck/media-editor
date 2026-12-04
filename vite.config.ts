import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { defineConfig, type Plugin } from "vite";

const CACHE_PREFIX = "pocket-media-processor";

export function getPrecacheEntries(distDir: string): string[] {
  if (!existsSync(distDir)) {
    return [];
  }

  const entries = new Set<string>(["/index.html", "/manifest.webmanifest"]);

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
        entries.add(`/${relativePath}`);
      }
    }
  }

  visit(distDir);
  entries.delete("/sw.js");
  return [...entries].sort();
}

function createCacheName(entries: string[], distDir: string): string {
  const hash = createHash("sha256");
  for (const entry of entries) {
    hash.update(entry);
    const filePath = join(distDir, entry.replace(/^\/+/, ""));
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
        const entries = getPrecacheEntries(distDir);
        const cacheName = createCacheName(entries, distDir);
        const sourcePath = join(distDir, "sw.js");
        if (!existsSync(sourcePath)) {
          throw new Error("Built service worker not found.");
        }

        const source = readFileSync(sourcePath, "utf8")
          .replace("__CACHE_NAME__", cacheName)
          .replace("__PRECACHE_MANIFEST__", JSON.stringify(entries));
        writeFileSync(sourcePath, source);
      },
    },
  };
}

export default defineConfig({
  plugins: [serviceWorkerPlugin()],
});
