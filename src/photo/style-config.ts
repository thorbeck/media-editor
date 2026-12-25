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
  film?: FilmSettings;
}

export interface FilmSettings {
  fade: number;
  rolloff: number;
  shadowTint: number;
  highlightTint: number;
  grain: number;
  halation: number;
}

export const FILM_RANGES: Readonly<Record<keyof FilmSettings, readonly [number, number]>> = {
  fade: [0, 0.1],
  rolloff: [0, 0.5],
  shadowTint: [-0.1, 0.1],
  highlightTint: [-0.1, 0.1],
  grain: [0, 0.1],
  halation: [0, 0.3],
};

export const FILM_PRESETS: Readonly<Record<string, { label: string; settings: PhotoStyleSettings }>> = {
  gold: {
    label: "Gold 200 inspired",
    settings: { style: { ...neutralStyleValues(), warmth: 0.22, saturation: 0.12, contrast: 0.08 }, strength: 100,
      film: { fade: 0.018, rolloff: 0.18, shadowTint: -0.015, highlightTint: 0.045, grain: 0.022, halation: 0.06 } },
  },
  portra: {
    label: "Portra 400 inspired",
    settings: { style: { ...neutralStyleValues(), warmth: 0.08, saturation: -0.06, contrast: -0.05 }, strength: 100,
      film: { fade: 0.035, rolloff: 0.28, shadowTint: -0.02, highlightTint: 0.025, grain: 0.014, halation: 0.035 } },
  },
  superia: {
    label: "Superia 400 inspired",
    settings: { style: { ...neutralStyleValues(), warmth: -0.03, saturation: 0.15, contrast: 0.1 }, strength: 100,
      film: { fade: 0.015, rolloff: 0.16, shadowTint: -0.04, highlightTint: 0.01, grain: 0.026, halation: 0.025 } },
  },
};

function neutralStyleValues(): PhotoStyle {
  return { exposure: 0, contrast: 0, saturation: 0, vibrance: 0, warmth: 0, shadows: 0, highlights: 0, localContrast: 0 };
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
  const result: PhotoStyleSettings = {
    style,
    strength: Math.min(100, Math.max(0, settings.strength)),
  };
  if (settings.film) {
    const film = {} as FilmSettings;
    for (const key of Object.keys(FILM_RANGES) as (keyof FilmSettings)[]) {
      const [minimum, maximum] = FILM_RANGES[key];
      const value = settings.film[key];
      film[key] = Number.isFinite(value) ? Math.min(maximum, Math.max(minimum, value)) : 0;
    }
    result.film = film;
  }
  return result;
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
    ...(settings.film ? { film: { ...settings.film } } : {}),
  };
}

export function serializePhotoStyleSettings(settings: PhotoStyleSettings): string {
  return JSON.stringify(clampStyleSettings(settings));
}
