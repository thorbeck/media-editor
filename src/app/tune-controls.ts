import type { EditorEdits } from "./editor-edits";
import {
  clonePhotoStyleSettings,
  FILM_PRESETS,
  FILM_RANGES,
  NEUTRAL_PHOTO_STYLE,
  PHOTO_STYLE_RANGES,
  type FilmSettings,
  type PhotoStyle,
  type PhotoStyleSettings,
} from "../photo/style-config";

const styleLabels: Record<keyof PhotoStyle, string> = {
  exposure: "Exposure", contrast: "Contrast", saturation: "Saturation", vibrance: "Vibrance",
  warmth: "Warmth", shadows: "Shadows", highlights: "Highlights", localContrast: "Local contrast",
};

const filmLabels: Record<keyof FilmSettings, string> = {
  fade: "Lifted blacks", rolloff: "Highlight roll-off", shadowTint: "Shadow tint",
  highlightTint: "Highlight tint", grain: "Grain", halation: "Halation",
};

interface Adjustment {
  label: string;
  range: readonly [number, number];
  precision: number;
  read: (settings: PhotoStyleSettings) => number;
  write: (settings: PhotoStyleSettings, value: number) => void;
}

export function bindTune(
  panel: HTMLElement,
  edits: EditorEdits,
  savedDefault: () => PhotoStyleSettings,
  renderPreview: () => void,
  photo: boolean,
): () => void {
  const adjustments = new Map<string, Adjustment>([["strength", {
    label: "Strength", range: [0, 100], precision: 0,
    read: (settings) => settings.strength,
    write: (settings, value) => { settings.strength = value; },
  }]]);
  const toolbar = document.createElement("div");
  toolbar.className = "tune-toolbar";
  const chooser = document.createElement("select");
  chooser.setAttribute("aria-label", "Adjustment");
  chooser.add(new Option("Strength", "strength"));
  for (const key of Object.keys(styleLabels) as (keyof PhotoStyle)[]) {
    const label = styleLabels[key];
    adjustments.set(key, {
      label, range: PHOTO_STYLE_RANGES[key], precision: 2,
      read: (settings) => settings.style[key],
      write: (settings, value) => { settings.style[key] = value; },
    });
    chooser.add(new Option(label, key));
  }

  const filmGroup = document.createElement("optgroup");
  filmGroup.label = "Film adjustments";
  if (photo) {
    chooser.add(new Option("Film-inspired look", "look"));
    for (const key of Object.keys(filmLabels) as (keyof FilmSettings)[]) {
      const label = filmLabels[key];
      adjustments.set(key, {
        label, range: FILM_RANGES[key], precision: 3,
        read: (settings) => settings.film?.[key] ?? 0,
        write: (settings, value) => { if (settings.film) settings.film[key] = value; },
      });
      filmGroup.append(new Option(label, key));
    }
  }

  const resetAll = document.createElement("button");
  resetAll.type = "button";
  resetAll.className = "workspace-button";
  resetAll.textContent = "Reset all";
  toolbar.append(chooser, resetAll);

  const row = document.createElement("div");
  row.className = "tune-row";
  const name = document.createElement("label");
  const slider = document.createElement("input");
  slider.id = "tune-value";
  slider.type = "range";
  name.htmlFor = slider.id;
  const output = document.createElement("output");
  output.htmlFor = slider.id;
  output.setAttribute("aria-hidden", "true");
  const reset = document.createElement("button");
  reset.type = "button";
  reset.className = "workspace-button";
  reset.textContent = "Reset";
  row.append(name, slider, output, reset);

  const look = document.createElement("select");
  look.setAttribute("aria-label", "Film-inspired look");
  look.add(new Option("Current settings", "custom"));
  look.add(new Option("Neutral", "neutral"));
  for (const [key, preset] of Object.entries(FILM_PRESETS)) look.add(new Option(preset.label, key));

  const sync = (): void => {
    const hasFilm = photo && !!edits.preview.style.film;
    if (hasFilm && !filmGroup.parentElement) chooser.append(filmGroup);
    if (!hasFilm) filmGroup.remove();
    if (!chooser.value) chooser.value = "strength";
    const adjustment = adjustments.get(chooser.value);
    row.hidden = !adjustment;
    look.hidden = !!adjustment;
    if (!adjustment) return;

    const { label, range, precision } = adjustment;
    const value = adjustment.read(edits.preview.style);
    name.textContent = label;
    slider.min = String(range[0]);
    slider.max = String(range[1]);
    slider.step = String(10 ** -precision);
    slider.value = String(value);
    const sign = range[0] < 0 && value > 0 ? "+" : "";
    const formatted = precision === 0 ? value + "%" : sign + value.toFixed(precision);
    slider.setAttribute("aria-valuetext", formatted);
    output.textContent = formatted;
    reset.setAttribute("aria-label", "Reset " + label.toLowerCase());
  };

  const update = (): void => {
    sync();
    renderPreview();
  };

  chooser.addEventListener("change", sync);
  slider.addEventListener("input", () => {
    adjustments.get(chooser.value)?.write(edits.preview.style, slider.valueAsNumber);
    look.value = "custom";
    update();
  });
  reset.addEventListener("click", () => {
    const adjustment = adjustments.get(chooser.value);
    adjustment?.write(edits.preview.style, adjustment.read(savedDefault()));
    look.value = "custom";
    update();
  });
  resetAll.addEventListener("click", () => {
    edits.preview.style = clonePhotoStyleSettings(savedDefault());
    look.value = "custom";
    update();
  });
  look.addEventListener("change", () => {
    if (look.value === "custom") return;
    edits.preview.style = look.value === "neutral"
      ? { style: { ...NEUTRAL_PHOTO_STYLE }, strength: 100 }
      : clonePhotoStyleSettings(FILM_PRESETS[look.value].settings);
    update();
  });

  panel.append(toolbar, row);
  if (photo) panel.append(look);
  return () => {
    chooser.value = "strength";
    look.value = "custom";
    sync();
  };
}
