/**
 * Stable, serializable photo style configuration.
 *
 * All color values use SDR sRGB as the source convention. The shader linearizes
 * sRGB for blending and converts back to sRGB after processing.
 * Strength is percent; zero always produces the original image.
 */
export interface PhotoStyle {
  exposure: number;
  contrast: number;
  saturation: number;
  vibrance: number;
  warmth: number;
  shadows: number;
  highlights: number;
  localContrast: number;
}

export interface PhotoStyleSettings {
  style: PhotoStyle;
  strength: number;
}

export const PHOTO_STYLE_RANGES: Readonly<Record<keyof PhotoStyle, readonly [number, number]>> =
  {
    exposure: [-2, 2],
    contrast: [-1, 1],
    saturation: [-1, 1],
    vibrance: [-1, 1],
    warmth: [-1, 1],
    shadows: [-1, 1],
    highlights: [-1, 1],
    localContrast: [0, 1],
  };

export const NEUTRAL_PHOTO_STYLE: Readonly<PhotoStyle> = Object.freeze({
  exposure: 0,
  contrast: 0,
  saturation: 0,
  vibrance: 0,
  warmth: 0,
  shadows: 0,
  highlights: 0,
  localContrast: 0,
});

export const DEFAULT_PHOTO_STYLE: Readonly<PhotoStyle> = Object.freeze({
  exposure: 0.08,
  contrast: 0.12,
  saturation: 0.10,
  vibrance: 0.18,
  warmth: 0.04,
  shadows: 0.10,
  highlights: -0.06,
  localContrast: 0.18,
});

export const DEFAULT_PHOTO_STRENGTH = 78;

export function clampStyleSettings(settings: PhotoStyleSettings): PhotoStyleSettings {
  const style = {} as PhotoStyle;
  for (const key of Object.keys(PHOTO_STYLE_RANGES) as (keyof PhotoStyle)[]) {
    const [minimum, maximum] = PHOTO_STYLE_RANGES[key];
    style[key] = Math.min(maximum, Math.max(minimum, settings.style[key]));
  }
  return {
    style,
    strength: Math.min(100, Math.max(0, settings.strength)),
  };
}

export function createDefaultStyleSettings(): PhotoStyleSettings {
  return {
    style: { ...DEFAULT_PHOTO_STYLE },
    strength: DEFAULT_PHOTO_STRENGTH,
  };
}

export function clonePhotoStyleSettings(
  settings: PhotoStyleSettings,
): PhotoStyleSettings {
  return {
    style: { ...settings.style },
    strength: settings.strength,
  };
}

export function serializePhotoStyleSettings(settings: PhotoStyleSettings): string {
  return JSON.stringify(clampStyleSettings(settings));
}
