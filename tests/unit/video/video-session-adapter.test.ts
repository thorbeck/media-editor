import { bindVideoPlayback } from "../../../src/app/video-playback";
import { EditorEdits } from "../../../src/app/editor-edits";
import { createDefaultStyleSettings } from "../../../src/photo/style-config";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  canPlayLocalVideoType,
  detectVideoDynamicRangeWarning,
  isHtmlVideoPlaybackSupported,
  VideoSessionAdapter,
} from "../../../src/video/video-session-adapter";

describe("video session adapter capability detection", () => {
  test("requires HTML video playback support", () => {
    expect(isHtmlVideoPlaybackSupported(null)).toBe(false);
    expect(isHtmlVideoPlaybackSupported({
      canPlayType: () => "probably",
    })).toBe(true);
  });

  test("accepts unknown MIME types and rejects unsupported declared types", () => {
    expect(canPlayLocalVideoType({
      canPlayType: () => "",
    }, "")).toBe(true);
    expect(canPlayLocalVideoType({
      canPlayType: () => "",
    }, "video/unsupported")).toBe(false);
  });

  test("communicates SDR limits and known HDR metadata", () => {
    expect(detectVideoDynamicRangeWarning("clip.mp4", "video/mp4")).toContain("SDR");
    expect(detectVideoDynamicRangeWarning("hdr-hevc.mp4", "video/mp4")).toContain("HDR");
  });
});

class VideoStub extends EventTarget {
  readyState = 2;
  videoWidth = 640;
  videoHeight = 360;
  paused = true;
  currentTime = 0;
  duration = 10;
  ended = false;
  private nextFrame = 0;
  readonly frames = new Map<number, () => void>();

  canPlayType(): CanPlayTypeResult { return "probably"; }
  async play(): Promise<void> {
    this.paused = false;
    this.dispatchEvent(new Event("playing"));
  }
  pause(): void {
    this.paused = true;
    this.dispatchEvent(new Event("pause"));
  }
  removeAttribute = vi.fn();
  load = vi.fn();
  requestVideoFrameCallback(callback: () => void): number {
    this.frames.set(++this.nextFrame, callback);
    return this.nextFrame;
  }
  cancelVideoFrameCallback(id: number): void { this.frames.delete(id); }

  advanceFrame(): void {
    const [id, callback] = this.frames.entries().next().value!;
    this.frames.delete(id);
    callback();
  }
}

function createSession(video: VideoStub) {
  const visibility = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal("document", Object.assign(visibility, {
    createElement: () => video,
  }));
  vi.stubGlobal("HTMLVideoElement", VideoStub);
  vi.stubGlobal("HTMLMediaElement", { HAVE_CURRENT_DATA: 2 });
  const adapter = new VideoSessionAdapter(new Blob([], { type: "video/mp4" }), "clip.mp4");
  return { adapter, visibility };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("video session lifecycle", () => {
  test("runs one frame loop and stops while hidden, paused, or disposed", async () => {
    const video = new VideoStub();
    const { adapter, visibility } = createSession(video);
    const render = vi.fn();

    await video.play();
    adapter.startFrameRendering(render);
    adapter.startFrameRendering(render);
    expect(video.frames.size).toBe(1);
    video.advanceFrame();
    expect(render).toHaveBeenCalledExactlyOnceWith(video);

    visibility.hidden = true;
    visibility.dispatchEvent(new Event("visibilitychange"));
    expect(video.frames.size).toBe(0);
    visibility.hidden = false;
    visibility.dispatchEvent(new Event("visibilitychange"));
    expect(video.frames.size).toBe(1);
    video.pause();
    adapter.stopFrameRendering();
    expect(video.frames.size).toBe(0);

    await video.play();
    adapter.startFrameRendering(render);
    adapter.dispose();
    expect(video.frames.size).toBe(0);
    expect(video.paused).toBe(true);
    expect(video.load).toHaveBeenCalledOnce();
    expect(render).toHaveBeenCalledOnce();
  });

  test("session replacement rejects pending decode and revokes the old source", async () => {
    const revoke = vi.spyOn(URL, "revokeObjectURL");
    const video = new VideoStub();
    video.readyState = 0;
    const { adapter } = createSession(video);
    const ready = adapter.waitForReady();
    adapter.dispose();
    video.dispatchEvent(new Event("loadeddata"));
    await expect(ready).rejects.toMatchObject({ name: "AbortError" });
    expect(revoke).toHaveBeenCalledExactlyOnceWith(adapter.objectUrl);

    const replacement = createSession(new VideoStub()).adapter;
    await expect(replacement.waitForReady()).resolves.toBeUndefined();
    replacement.dispose();
  });
});

test("crop pauses playback and seeking renders without committing the crop", async () => {
  class Control extends EventTarget {
    textContent = "";
    value = "";
    disabled = false;
    get valueAsNumber(): number { return Number(this.value); }
    setAttribute = vi.fn();
    append = vi.fn();
  }

  const video = new VideoStub();
  const { adapter } = createSession(video);
  const play = new Control();
  const seek = new Control();
  const controls = [new Control(), play, seek, new Control()];
  Object.assign(document, { createElement: () => controls.shift()! });
  const edits = new EditorEdits(createDefaultStyleSettings());
  const render = vi.fn();
  const scheduleExport = vi.fn();
  const playback = bindVideoPlayback(adapter, render, vi.fn());

  await video.play();
  expect(video.frames.size).toBe(1);
  edits.open("crop");
  playback.setCropping(true);
  edits.preview.geometry.aspect = "1:1";

  expect(video.paused).toBe(true);
  expect(video.frames.size).toBe(0);
  expect(play.disabled).toBe(true);
  seek.value = "4.5";
  seek.dispatchEvent(new Event("input"));
  expect(video.currentTime).toBe(4.5);
  render.mockClear();
  video.dispatchEvent(new Event("seeked"));

  expect(render).toHaveBeenCalledOnce();
  expect(edits.preview.geometry.aspect).toBe("1:1");
  expect(edits.snapshot().geometry.aspect).toBe("original");
  expect(scheduleExport).not.toHaveBeenCalled();

  if (edits.close(true)) scheduleExport(edits.snapshot());
  playback.setCropping(false);
  expect(scheduleExport).toHaveBeenCalledExactlyOnceWith(edits.snapshot());
  expect(edits.snapshot().geometry.aspect).toBe("1:1");
  expect(video.paused).toBe(true);
  expect(play.disabled).toBe(false);

  adapter.dispose();
  render.mockClear();
  video.dispatchEvent(new Event("seeked"));
  expect(render).not.toHaveBeenCalled();
});
