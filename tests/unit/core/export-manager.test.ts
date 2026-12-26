import { afterEach, describe, expect, test, vi } from "vitest";
import { ExportManager, type ExportSource } from "../../../src/core/export-manager";

function createSource(name = "photo.jpg"): ExportSource {
  return {
    blob: new Blob(["image-bytes"], { type: "image/jpeg" }),
    name,
    type: "image/jpeg",
    lastModified: 1,
  };
}

describe("export manager", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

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
    expect(manager.getState().phase).toBe("ready");
    expect(manager.getState().errorMessage).toBe("Sharing failed.");
    const originalFile = manager.getState().preparedFile;

    expect(manager.startShare()).toBe(true);
    manager.finishShare();
    expect(manager.getState().phase).toBe("ready");
    expect(manager.getState().preparedFile).toBe(originalFile);

    manager.invalidate();
    await manager.prepare(createSource("retry.jpg"));
    expect(manager.startShare()).toBe(true);
    manager.finishShare();
    expect(manager.getState().phase).toBe("ready");
  });

  test("debounces prepare and ignores stale scheduled work", async () => {
    vi.useFakeTimers();
    const resolver: { current?: (file: File) => void } = {};
    const manager = new ExportManager(
      () =>
        new Promise<File>((resolve) => {
          resolver.current = resolve;
        }),
    );

    const onComplete = vi.fn();
    manager.schedule(createSource("first.jpg"), 250, onComplete);
    expect(manager.getState().phase).toBe("preparing");
    await vi.advanceTimersByTimeAsync(249);
    expect(resolver.current).toBeUndefined();

    await vi.advanceTimersByTimeAsync(1);
    expect(resolver.current).toBeDefined();

    manager.invalidate();
    resolver.current?.(
      new File(["old"], "first.jpg", { type: "image/jpeg", lastModified: 2 }),
    );
    await vi.runAllTimersAsync();

    expect(manager.getState().phase).toBe("idle");
    expect(manager.getState().preparedFile).toBeNull();
    expect(onComplete).not.toHaveBeenCalled();
  });

  test("automatically prepares the latest scheduled output for sharing", async () => {
    vi.useFakeTimers();
    const manager = new ExportManager();
    const onComplete = vi.fn();
    manager.schedule(createSource("old.jpg"), 250, onComplete);
    manager.schedule(createSource("latest.jpg"), 250, onComplete);

    await vi.runAllTimersAsync();

    expect(onComplete).toHaveBeenCalledExactlyOnceWith(manager.getState());
    expect(manager.getState().preparedFile?.name).toBe("latest.jpg");
    expect(manager.startShare()).toBe(true);
  });

  test("late progress and failure cannot change readiness for the newer revision", async () => {
    vi.useFakeTimers();
    const manager = new ExportManager();
    let rejectStale: (error: Error) => void = () => { throw new Error("Missing encoder"); };
    const oldComplete = vi.fn();
    const oldProgress = vi.fn();
    let reportProgress: (() => void) | undefined;
    const oldJob = manager.schedule(createSource("old.mp4"), 0, oldComplete, oldProgress,
      (_source, _signal, progress) => {
        reportProgress = () => progress(0.9, 1);
        return new Promise<File>((_resolve, reject) => { rejectStale = reject; });
      });
    await vi.runAllTimersAsync();
    expect(manager.startShare()).toBe(false);

    const newJob = manager.schedule(createSource("current.mp4"), 0);
    expect(newJob.revision).toBeGreaterThan(oldJob.revision);
    await vi.runAllTimersAsync();
    reportProgress?.();
    rejectStale(new Error("Stale encoder error"));
    await vi.runAllTimersAsync();

    expect(oldProgress).not.toHaveBeenCalled();
    expect(oldComplete).not.toHaveBeenCalled();
    expect(manager.getState()).toMatchObject({
      revision: newJob.revision,
      phase: "ready",
      preparedFile: { name: "current.mp4" },
      errorMessage: null,
    });
  });

  test("cancels preparation", async () => {
    let resolveBuild: ((file: File) => void) | undefined;
    const manager = new ExportManager(
      (_source, _signal, onProgress) =>
        new Promise<File>((resolve) => {
          resolveBuild = resolve;
          onProgress(0.25, 1);
        }),
    );

    manager.prepare(createSource());
    await Promise.resolve();

    expect(manager.getState().phase).toBe("preparing");
    manager.cancel();
    expect(manager.getState().phase).toBe("idle");
    expect(manager.getState().preparedFile).toBeNull();

    resolveBuild?.(
      new File(["cancelled"], "old.mp4", { type: "video/mp4" }),
    );
  });
});
