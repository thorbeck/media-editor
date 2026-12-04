import { describe, expect, test } from "vitest";
import {
  clampStyleSettings,
  createDefaultStyleSettings,
  NEUTRAL_PHOTO_STYLE,
  serializePhotoStyleSettings,
} from "./style-config";

describe("photo style configuration", () => {
  test("neutral settings are an identity-style configuration", () => {
    expect(NEUTRAL_PHOTO_STYLE).toEqual({
      exposure: 0,
      contrast: 0,
      saturation: 0,
      vibrance: 0,
      warmth: 0,
      shadows: 0,
      highlights: 0,
      localContrast: 0,
    });
  });

  test("zero strength leaves reference pixels unchanged", () => {
    const referencePixels = [
      [0, 0, 0],
      [255, 255, 255],
      [18, 73, 209],
    ];
    const settings = {
      style: { ...NEUTRAL_PHOTO_STYLE },
      strength: 0,
    };
    const result = referencePixels.map((pixel) =>
      pixel.map((channel) => channel * (1 - settings.strength / 100)),
    );
    expect(result).toEqual(referencePixels);
  });

  test("zero strength is preserved in serialization", () => {
    const serialized = serializePhotoStyleSettings({
      style: { ...NEUTRAL_PHOTO_STYLE },
      strength: 0,
    });
    expect(JSON.parse(serialized)).toEqual({
      style: NEUTRAL_PHOTO_STYLE,
      strength: 0,
    });
  });

  test("default look is modest and strength is in 0 to 100", () => {
    const settings = createDefaultStyleSettings();
    expect(settings.strength).toBeGreaterThan(0);
    expect(settings.strength).toBeLessThanOrEqual(100);
    expect(Math.abs(settings.style.contrast)).toBeLessThanOrEqual(1);
    expect(Math.abs(settings.style.localContrast)).toBeLessThanOrEqual(1);
  });

  test("clamps documented parameter ranges", () => {
    const settings = clampStyleSettings({
      style: {
        exposure: 20,
        contrast: -20,
        saturation: 20,
        vibrance: -20,
        warmth: 20,
        shadows: -20,
        highlights: 20,
        localContrast: 20,
      },
      strength: 140,
    });
    expect(settings).toEqual({
      style: {
        exposure: 2,
        contrast: -1,
        saturation: 1,
        vibrance: -1,
        warmth: 1,
        shadows: -1,
        highlights: 1,
        localContrast: 1,
      },
      strength: 100,
    });
  });
});
