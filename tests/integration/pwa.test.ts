import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { getPrecacheEntries } from "../../vite.config";

const temporaryDirectories: string[] = [];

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

  test("handles only the in-scope share POST in the service worker", () => {
    const source = readFileSync(join(process.cwd(), "public", "sw.js"), "utf8");

    expect(source).toContain("requestUrl.pathname === `${BASE_PATH}share`");
    expect(source).toContain('formData.get("media")');
    expect(source).toContain("for (const value of formData.values())");
    expect(source).toContain("await persistSharedMedia(media)");
    expect(source).toContain("303");
  });

  test("falls back to app shell when a session route returns 404", () => {
    const source = readFileSync(join(process.cwd(), "public", "sw.js"), "utf8");

    expect(source).toContain("response.status !== 404");
    expect(source).toContain("caches.match(`${BASE_PATH}index.html`)");
  });
});
