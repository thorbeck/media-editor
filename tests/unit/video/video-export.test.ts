import { describe, expect, test } from "vitest";
import { fitVideoExportSize } from "../../../src/video/video-export";

describe("video export sizing", () => {
  test("fits landscape video within 1920x1080 without upscaling", () => {
    expect(fitVideoExportSize({ width: 3840, height: 2160 })).toEqual({
      width: 1920,
      height: 1080,
    });
    expect(fitVideoExportSize({ width: 640, height: 360 })).toEqual({
      width: 640,
      height: 360,
    });
  });

  test("fits portrait video within 1080x1920 and aligns to even dimensions", () => {
    expect(fitVideoExportSize({ width: 1080, height: 1920 })).toEqual({
      width: 1080,
      height: 1920,
    });
    expect(fitVideoExportSize({ width: 1081, height: 1921 })).toEqual({
      width: 1080,
      height: 1918,
    });
  });

  test("rejects unusable dimensions", () => {
    expect(() => fitVideoExportSize({ width: 0, height: 1080 })).toThrow(
      "no usable dimensions",
    );
  });

  test("does not upscale a crop too narrow for even encoder dimensions", () => {
    expect(() => fitVideoExportSize({ width: 1, height: 1080 })).toThrow(
      "too small to encode without upscaling",
    );
  });
});
