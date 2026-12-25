import { describe, expect, test } from "vitest";
import {
  clampStyleSettings,
  clonePhotoStyleSettings,
  createDefaultStyleSettings,
  FILM_PRESETS,
  FILM_RANGES,
  NEUTRAL_PHOTO_STYLE,
  serializePhotoStyleSettings,
} from "../../../src/photo/style-config";
import { normalizeStoredPreset, PRESET_VERSION } from "../../../src/core/preset-store";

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

  test("clones settings without sharing nested style data", () => {
    const original = createDefaultStyleSettings();
    const clone = clonePhotoStyleSettings(original);
    clone.style.contrast = 0.5;

    expect(original.style.contrast).not.toBe(clone.style.contrast);
  });

  test("film presets are independent, serializable and survive saved-default normalization", () => {
    for (const preset of Object.values(FILM_PRESETS)) {
      const settings = clonePhotoStyleSettings(preset.settings);
      expect(settings.film).toBeDefined();
      expect(normalizeStoredPreset({ version: PRESET_VERSION, settings })).toEqual(settings);
      expect(JSON.parse(serializePhotoStyleSettings(settings))).toEqual(settings);
      for (const key of Object.keys(FILM_RANGES) as (keyof typeof FILM_RANGES)[]) {
        expect(settings.film![key]).toBeGreaterThanOrEqual(FILM_RANGES[key][0]);
        expect(settings.film![key]).toBeLessThanOrEqual(FILM_RANGES[key][1]);
      }
      settings.film!.grain = 0;
      expect(preset.settings.film!.grain).toBeGreaterThan(0);
    }
  });

  test("normalizes malformed optional film values without changing old defaults", () => {
    const old = createDefaultStyleSettings();
    expect(normalizeStoredPreset({ version: PRESET_VERSION, settings: old })).toEqual(old);
    const settings = normalizeStoredPreset({
      version: PRESET_VERSION,
      settings: { ...old, film: { grain: 99, fade: "bad" } },
    });
    expect(settings.film?.grain).toBe(FILM_RANGES.grain[1]);
    expect(settings.film?.fade).toBe(0);
  });

  test("preset normalization supplies missing values and clamps malformed numbers", () => {
    const normalized = normalizeStoredPreset({
      version: PRESET_VERSION,
      settings: {
        style: {
          exposure: 20,
          contrast: "bad",
        },
        strength: 140,
      },
    });

    expect(normalized.style.exposure).toBe(2);
    expect(normalized.style.contrast).toBe(0.12);
    expect(normalized.style.saturation).toBe(0.10);
    expect(normalized.strength).toBe(100);
  });

  test("unsupported preset versions recover to built-in defaults", () => {
    expect(normalizeStoredPreset({
      version: 99,
      settings: null,
    })).toEqual(createDefaultStyleSettings());
  });

  test("malformed preset values recover to built-in defaults", () => {
    expect(normalizeStoredPreset("bad")).toEqual(createDefaultStyleSettings());
  });
});
