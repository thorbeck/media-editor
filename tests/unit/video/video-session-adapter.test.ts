import { describe, expect, test } from "vitest";
import {
  canPlayLocalVideoType,
  detectVideoDynamicRangeWarning,
  isHtmlVideoPlaybackSupported,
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
