import {
  clampStyleSettings,
  clonePhotoStyleSettings,
  createDefaultStyleSettings,
  DEFAULT_PHOTO_STYLE,
  DEFAULT_PHOTO_STRENGTH,
  PHOTO_STYLE_RANGES,
  FILM_RANGES,
  type FilmSettings,
  type PhotoStyle,
  type PhotoStyleSettings,
} from "../photo/style-config";

export const PRESET_VERSION = 1;
export const DEFAULT_PRESET_KEY = "photo-default";

export interface StoredPhotoPreset {
  version: number;
  settings: PhotoStyleSettings;
}

export interface PresetLoadResult {
  settings: PhotoStyleSettings;
  warning: string | null;
}

const DATABASE_NAME = "pocket-media-editor-presets";
const STORE_NAME = "presets";

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function asFiniteNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function normalizeStoredPreset(value: unknown): PhotoStyleSettings {
  const fallback = createDefaultStyleSettings();
  if (typeof value !== "object" || value === null) {
    return fallback;
  }

  const record = value as Record<string, unknown>;
  if (record.version !== PRESET_VERSION) {
    return fallback;
  }
  if (typeof record.settings !== "object" || record.settings === null) {
    return fallback;
  }

  const settingsRecord = record.settings as Record<string, unknown>;
  const styleRecord =
    typeof settingsRecord.style === "object" && settingsRecord.style !== null
      ? settingsRecord.style as Record<string, unknown>
      : {};
  const style = {} as PhotoStyle;

  for (const key of Object.keys(PHOTO_STYLE_RANGES) as (keyof PhotoStyle)[]) {
    const fallbackStyle = DEFAULT_PHOTO_STYLE[key];
    const candidate = asFiniteNumber(styleRecord[key], fallbackStyle);
    const [minimum, maximum] = PHOTO_STYLE_RANGES[key];
    style[key] = Math.min(maximum, Math.max(minimum, candidate));
  }

  const strength = asFiniteNumber(
    settingsRecord.strength,
    DEFAULT_PHOTO_STRENGTH,
  );
  const filmRecord = typeof settingsRecord.film === "object" && settingsRecord.film !== null
    ? settingsRecord.film as Record<string, unknown>
    : null;
  const film = filmRecord ? {} as FilmSettings : undefined;
  if (film && filmRecord) {
    for (const key of Object.keys(FILM_RANGES) as (keyof FilmSettings)[]) {
      film[key] = asFiniteNumber(filmRecord[key], 0);
    }
  }
  return clampStyleSettings({
    style,
    strength,
    ...(film ? { film } : {}),
  });
}

export async function readDefaultPreset(): Promise<PresetLoadResult> {
  let database: IDBDatabase;
  try {
    database = await openDatabase();
  } catch {
    return {
      settings: createDefaultStyleSettings(),
      warning: "Saved defaults could not be opened. Built-in defaults are active.",
    };
  }

  try {
    return await new Promise<PresetLoadResult>((resolve) => {
      const transaction = database.transaction(STORE_NAME, "readonly");
      const request = transaction.objectStore(STORE_NAME).get(DEFAULT_PRESET_KEY);
      request.onsuccess = () => {
        if (request.result === undefined) {
          resolve({
            settings: createDefaultStyleSettings(),
            warning: null,
          });
          return;
        }
        resolve({
          settings: normalizeStoredPreset(request.result),
          warning: null,
        });
      };
      request.onerror = () => resolve({
        settings: createDefaultStyleSettings(),
        warning: "Saved defaults could not be read. Built-in defaults are active.",
      });
      transaction.onabort = () => resolve({
        settings: createDefaultStyleSettings(),
        warning: "Saved defaults could not be read. Built-in defaults are active.",
      });
    });
  } finally {
    database.close();
  }
}

export async function writeDefaultPreset(
  settings: PhotoStyleSettings,
): Promise<void> {
  const database = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const preset: StoredPhotoPreset = {
        version: PRESET_VERSION,
        settings: clonePhotoStyleSettings(clampStyleSettings(settings)),
      };
      const transaction = database.transaction(STORE_NAME, "readwrite");
      transaction.objectStore(STORE_NAME).put(preset, DEFAULT_PRESET_KEY);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}
