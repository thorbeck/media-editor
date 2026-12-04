import { describe, expect, test } from "vitest";
import { ExportManager, type ExportSource } from "./export-manager";

function createSource(name = "photo.jpg"): ExportSource {
  return {
    blob: new Blob(["image-bytes"], { type: "image/jpeg" }),
    name,
    type: "image/jpeg",
    lastModified: 1,
  };
}

describe("export manager", () => {
  test("prepares a file and reaches ready state", async () => {
    const manager = new ExportManager();

    await manager.prepare(createSource());

    const state = manager.getState();
    expect(state.phase).toBe("ready");
    expect(state.preparedFile?.name).toBe("photo.jpg");
  });

  test("ignores stale prepare completion after invalidate", async () => {
    const resolver: { current?: (file: File) => void } = {};
    const manager = new ExportManager(
      () =>
        new Promise<File>((resolve) => {
          resolver.current = resolve;
        }),
    );

    const pendingPrepare = manager.prepare(createSource());
    manager.invalidate();
    const resolveBuild = resolver.current;
    if (!resolveBuild) {
      throw new Error("Missing test resolver.");
    }
    resolveBuild(new File(["new"], "stale.jpg", { type: "image/jpeg", lastModified: 2 }));
    await pendingPrepare;

    const state = manager.getState();
    expect(state.phase).toBe("idle");
    expect(state.preparedFile).toBeNull();
  });

  test("supports share state transitions including failure and cancellation", async () => {
    const manager = new ExportManager();
    await manager.prepare(createSource());

    expect(manager.startShare()).toBe(true);
    expect(manager.getState().phase).toBe("sharing");

    manager.failShare("Sharing failed.");
    expect(manager.getState().phase).toBe("error");
    expect(manager.getState().preparedFile).not.toBeNull();

    manager.finishShare();
    expect(manager.getState().phase).toBe("error");

    manager.invalidate();
    await manager.prepare(createSource("retry.jpg"));
    expect(manager.startShare()).toBe(true);
    manager.finishShare();
    expect(manager.getState().phase).toBe("ready");
  });
});
