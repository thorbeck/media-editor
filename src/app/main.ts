import "./styles.css";
import { EditorEdits, type EditTool } from "./editor-edits";
import { EditorWorkspace } from "./editor-workspace";
import {
  cleanupAbandonedSessions,
  discardSession,
  getSession,
  type MediaSession,
} from "../core/media-session-store";
import { importMediaFile, parseSessionId, storageErrorMessage } from "../core/media-import";
import { ExportManager, type BuildExportFile, type ExportSource } from "../core/export-manager";
import { WebGlPhotoRenderer } from "../photo/photo-renderer";
import { decodePhoto, renderPhotoToBlob } from "../photo/photo-export";
import {
  clonePhotoStyleSettings,
  createDefaultStyleSettings,
  FILM_PRESETS,
  FILM_RANGES,
  PHOTO_STYLE_RANGES,
  NEUTRAL_PHOTO_STYLE,
  type FilmSettings,
  type PhotoStyle,
} from "../photo/style-config";
import { DESTINATION_PROFILES, type ExportAspect, type PhotoExportProfile } from "../photo/export-profile";
import { readDefaultPreset, writeDefaultPreset } from "../core/preset-store";
import {
  CROP_ASPECT_LABELS,
  clampStraightening,
  clonePhotoGeometry,
  createPhotoGeometry,
  drawPhotoGeometryToCanvas,
  rotatePhotoGeometry,
  setCropAspect,
  type CropAspect,
} from "../photo/photo-geometry";
import {
  analyzeOrientedPhotoTilt,
  isAutoAlignEnabled,
  setAutoAlignEnabled,
} from "../photo/photo-auto-align";
import {
  detectVideoDynamicRangeWarning,
  VideoSessionAdapter,
} from "../video/video-session-adapter";
import { exportVideoToMp4 } from "../video/video-export";

const workspace = new EditorWorkspace(updateActionButtons);
const input = document.querySelector<HTMLInputElement>("#media-input")!;
const chooseButton = document.querySelector<HTMLButtonElement>("#choose-media")!;
const replaceButton = document.querySelector<HTMLButtonElement>("#replace-media")!;
const discardButton = document.querySelector<HTMLButtonElement>("#discard-media")!;
const shareButton = document.querySelector<HTMLButtonElement>("#share-media")!;
const cancelExportButton = document.querySelector<HTMLButtonElement>("#cancel-export")!;
const retryExportButton = document.querySelector<HTMLButtonElement>("#retry-export")!;

let activeSessionId: string | null = null;
let exportManager = new ExportManager();
let retryExport: (() => void) | null = null;
let changingSession = false;
let sharing = false;
let activeSavedPhotoSettings = createDefaultStyleSettings();
let activePhotoRenderer: WebGlPhotoRenderer | null = null;
let activeVideoAdapter: VideoSessionAdapter | null = null;
let presetLoaded = false;
const presetLoadPromise = readDefaultPreset();
let pendingPresetSave = Promise.resolve();

function setStatus(message: string, isError = false): void {
  const selector = activeSessionId ? "#workspace-status" : "#import-status";
  const status = document.querySelector<HTMLElement>(selector)!;
  status.textContent = message;
  status.dataset.kind = isError ? "error" : "status";
}

function updateActionButtons(): void {
  const state = exportManager.getState();
  const readyFile = getShareableFile();
  shareButton.disabled = !readyFile || !canSharePreparedFile(readyFile);
  cancelExportButton.hidden = state.phase !== "preparing";
  retryExportButton.hidden = !retryExport || (state.phase !== "idle" && state.phase !== "error");
  chooseButton.disabled = changingSession;
  replaceButton.disabled = changingSession || sharing;
  discardButton.disabled = changingSession || sharing;
}

function getShareableFile(): File | null {
  if (changingSession || sharing || workspace.editing) return null;
  const { phase, preparedFile } = exportManager.getState();
  return phase === "ready" ? preparedFile : null;
}

function schedulePreparedExport(
  session: MediaSession,
  build: BuildExportFile,
  readyMessage = "Ready to share.",
): void {
  const manager = exportManager;
  const returnFocus = document.activeElement === retryExportButton;
  setStatus("Preparing to share...");
  manager.schedule(
    createExportSource(session),
    250,
    (state) => {
      if (manager !== exportManager) return;
      const returnFocus = document.activeElement === cancelExportButton;
      updateActionButtons();
      if (state.phase === "ready" && state.preparedFile) {
        if (canSharePreparedFile(state.preparedFile)) {
          setStatus(readyMessage);
        } else {
          setStatus("This browser cannot share this file. Open snapshift in Android Chrome to share.", true);
        }
      } else if (state.phase === "error") {
        setStatus(state.errorMessage ?? "Export failed. Try again.", true);
      }
      if (returnFocus) {
        if (!retryExportButton.hidden) retryExportButton.focus();
        else if (!shareButton.disabled) shareButton.focus();
        else workspace.name.focus();
      }
    },
    (progress) => {
      if (manager === exportManager) setStatus("Encoding MP4: " + Math.round(progress * 100) + "%");
    },
    build,
  );
  updateActionButtons();
  if (returnFocus) cancelExportButton.focus();
}

function mountEditor(
  media: { preview: HTMLCanvasElement; playback?: HTMLVideoElement },
  edits: EditorEdits,
  scheduleExport: () => void,
  sync: Record<EditTool, () => void>,
  restorePreview: (tool: EditTool) => void,
): void {
  workspace.mount({
    ...media,
    onEditOpen(tool) {
      edits.open(tool);
      sync[tool]();
    },
    onEditClose(tool, apply) {
      const changed = edits.close(apply);
      if (changed) scheduleExport();
      restorePreview(tool);
    },
  });
  retryExport = scheduleExport;
  scheduleExport();
}

function bindSaveDefault(
  button: HTMLButtonElement,
  edits: EditorEdits,
  updatePresetStatus: () => void,
): void {
  const manager = exportManager;
  button.addEventListener("click", () => {
    const settings = edits.snapshot().style;
    button.disabled = true;
    pendingPresetSave = pendingPresetSave.then(async () => {
      try {
        await writeDefaultPreset(settings);
        activeSavedPhotoSettings = settings;
        if (manager === exportManager) {
          updatePresetStatus();
          setStatus("Applied settings saved as the default.");
        }
      } catch {
        if (manager === exportManager) setStatus("The default preset could not be saved.", true);
      } finally {
        button.disabled = false;
      }
    });
  });
}

function createExportSource(session: {
  blob: Blob;
  name: string;
  type: string;
  lastModified?: number;
}): ExportSource {
  return {
    blob: session.blob,
    name: session.name,
    type: session.type,
    lastModified: session.lastModified ?? Date.now(),
  };
}

function createStyledPhotoFile(
  source: ExportSource,
  styledBlob: Blob,
): File {
  const name =
    source.name.replace(/\.[^.]+$/, "") + ".jpg";
  return new File([styledBlob], name, {
    type: "image/jpeg",
    lastModified: source.lastModified,
  });
}

function canSharePreparedFile(file: File): boolean {
  if (typeof navigator.share !== "function") {
    return false;
  }
  if (typeof navigator.canShare !== "function") {
    return true;
  }
  try {
    return navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

async function setupPhotoEditor(session: MediaSession): Promise<void> {
  const manager = exportManager;
  const [presetLoad] = await Promise.all([presetLoadPromise, pendingPresetSave]);
  if (manager !== exportManager) {
    return;
  }
  if (!presetLoaded) {
    activeSavedPhotoSettings = clonePhotoStyleSettings(presetLoad.settings);
    presetLoaded = true;
  }
  let exportProfile: PhotoExportProfile | undefined;
  const geometry = createPhotoGeometry();
  let alignmentUndo = null;
  if (presetLoad.warning) {
    setStatus(presetLoad.warning, true);
  }
  activePhotoRenderer?.dispose();
  activePhotoRenderer = null;

  const canvas = document.createElement("canvas");
  canvas.className = "photo-preview";
  canvas.setAttribute("aria-label", `Styled preview of ${session.name}`);

  const compareButton = document.createElement("button");
  compareButton.type = "button";
  compareButton.className = "compare-original";
  compareButton.textContent = "Hold to see original";
  compareButton.setAttribute("aria-pressed", "false");

  const { crop: cropControls, tune: tuneControls } = workspace;
  tuneControls.append(compareButton);
  const exportControls = workspace.destination;

  try {
    const decoded = await decodePhoto(session.blob);
    if (manager !== exportManager) {
      return;
    }
    if (isAutoAlignEnabled()) {
      const tilt = await analyzeOrientedPhotoTilt(decoded.image);
      if (manager !== exportManager) {
        return;
      }
      if (tilt.applied) {
        alignmentUndo = clonePhotoGeometry(geometry);
        geometry.straighteningDegrees = tilt.angle;
        setStatus(
          `Auto align applied (${tilt.angle.toFixed(1)}°, ${(tilt.confidence * 100).toFixed(0)}% confidence).`,
        );
      }
    }
    const edits = new EditorEdits(activeSavedPhotoSettings, geometry, alignmentUndo);
    const renderer = new WebGlPhotoRenderer(canvas);
    activePhotoRenderer = renderer;
    const maximumTextureSize = renderer.getMaximumTextureSize();
    let previewGeometryCanvas = document.createElement("canvas");

    const updateGeometryPreview = (): void => {
      drawPhotoGeometryToCanvas(
        decoded.image,
        { width: decoded.width, height: decoded.height },
        edits.preview.geometry,
        previewGeometryCanvas,
        Math.min(1200, maximumTextureSize),
      );
      canvas.width = previewGeometryCanvas.width;
      canvas.height = previewGeometryCanvas.height;
      renderer.setSource(
        previewGeometryCanvas,
        previewGeometryCanvas.width,
        previewGeometryCanvas.height,
      );
    };

    let comparingOriginal = false;
    const renderPreview = (): void => {
      updateGeometryPreview();
      if (!renderer.render({
        ...edits.preview.style,
        comparingOriginal,
      })) {
        setStatus("The photo preview could not be rendered.", true);
      }
    };

    renderPreview();

    const schedulePhotoExport = (): void => {
      const { style, geometry } = edits.snapshot();
      const profile = exportProfile && { ...exportProfile };
      schedulePreparedExport(session, async (source) => {
        const blob = await renderPhotoToBlob(source.blob, style, geometry, profile);
        return createStyledPhotoFile(source, blob);
      });
    };

    const lookLabel = document.createElement("label");
    lookLabel.textContent = "Film-inspired look ";
    const lookSelect = document.createElement("select");
    lookSelect.setAttribute("aria-label", "Film-inspired look");
    for (const [value, label] of [["custom", "Current settings"], ["neutral", "Neutral"], ...Object.entries(FILM_PRESETS).map(([key, preset]) => [key, preset.label])]) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      lookSelect.append(option);
    }
    lookLabel.append(lookSelect);
    tuneControls.append(lookLabel);
    const filmControls = document.createElement("div");
    tuneControls.append(filmControls);
    const filmInputs = new Map<keyof FilmSettings, HTMLInputElement>();
    for (const key of Object.keys(FILM_RANGES) as (keyof FilmSettings)[]) {
      const labels: Record<keyof FilmSettings, string> = {
        fade: "Lifted blacks", rolloff: "Highlight roll-off", shadowTint: "Shadow tint",
        highlightTint: "Highlight tint", grain: "Grain", halation: "Halation",
      };
      const label = document.createElement("label");
      label.className = "tune-row";
      label.textContent = labels[key];
      const slider = document.createElement("input");
      slider.type = "range";
      slider.min = String(FILM_RANGES[key][0]);
      slider.max = String(FILM_RANGES[key][1]);
      slider.step = "0.001";
      slider.setAttribute("aria-label", labels[key]);
      label.append(slider);
      filmControls.append(label);
      filmInputs.set(key, slider);
      slider.addEventListener("input", () => {
        if (!edits.preview.style.film) return;
        edits.preview.style.film[key] = slider.valueAsNumber;
        updatePresetStatus();
        renderPreview();
      });
    }
    lookSelect.addEventListener("change", () => {
      if (lookSelect.value === "custom") return;
      edits.preview.style = lookSelect.value === "neutral"
        ? { style: { ...NEUTRAL_PHOTO_STYLE }, strength: 100 }
        : clonePhotoStyleSettings(FILM_PRESETS[lookSelect.value].settings);
      syncTuneControls();
      renderPreview();
    });

    const profileNote = document.createElement("p");
    profileNote.textContent = "Prepare a centered crop for sharing. Choose the receiving app in the share sheet.";
    const profileAspect = document.createElement("select");
    profileAspect.setAttribute("aria-label", "Export aspect ratio");
    for (const value of ["current", "1:1", "4:5", "9:16", "16:9"]) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = value === "current" ? "Current crop" : value;
      profileAspect.append(option);
    }
    const profileInputs = new Map<"width" | "height" | "quality" | "sharpening", HTMLInputElement>();
    const profileFields = [
      ["width", "Maximum width (px)", 1, 8192, 1],
      ["height", "Maximum height (px)", 1, 8192, 1],
      ["quality", "JPEG quality", 0.1, 1, 0.01],
      ["sharpening", "Output sharpening", 0, 0.5, 0.01],
    ] as const;
    const profileFieldsContainer = document.createElement("div");
    profileFieldsContainer.className = "crop-grid";
    const aspectLabelExport = document.createElement("label");
    aspectLabelExport.textContent = "Export aspect";
    aspectLabelExport.append(profileAspect);
    profileFieldsContainer.append(aspectLabelExport);
    for (const [key, text, min, max, step] of profileFields) {
      const label = document.createElement("label");
      label.textContent = text;
      const field = document.createElement("input");
      field.type = "number";
      field.min = String(min);
      field.max = String(max);
      field.step = String(step);
      label.append(field);
      profileFieldsContainer.append(label);
      profileInputs.set(key, field);
    }
    const syncProfile = (): void => {
      if (!exportProfile) return;
      profileAspect.value = exportProfile.aspect;
      for (const [key, field] of profileInputs) field.value = String(exportProfile[key]);
    };
    const changeProfile = (): void => {
      if (!exportProfile) return;
      exportProfile.aspect = profileAspect.value as ExportAspect;
      for (const [key, , min, max] of profileFields) {
        const field = profileInputs.get(key)!;
        if (!Number.isFinite(field.valueAsNumber)) {
          field.value = String(exportProfile[key]);
          continue;
        }
        const value = key === "width" || key === "height" ? Math.round(field.valueAsNumber) : field.valueAsNumber;
        exportProfile[key] = Math.min(max, Math.max(min, value));
        field.value = String(exportProfile[key]);
      }
      schedulePhotoExport();
    };
    profileAspect.addEventListener("change", changeProfile);
    for (const field of profileInputs.values()) field.addEventListener("change", changeProfile);
    const profileActions = document.createElement("div");
    profileActions.className = "crop-action-row";
    for (const destination of ["snapchat", "instagram"] as const) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = `Prepare for ${destination === "snapchat" ? "Snapchat" : "Instagram"}`;
      button.addEventListener("click", () => {
        exportProfile = { ...DESTINATION_PROFILES[destination] };
        profileFieldsContainer.hidden = false;
        syncProfile();
        schedulePhotoExport();
      });
      profileActions.append(button);
    }
    const clearProfile = document.createElement("button");
    clearProfile.type = "button";
    clearProfile.textContent = "Use current crop";
    clearProfile.addEventListener("click", () => {
      exportProfile = undefined;
      profileFieldsContainer.hidden = true;
      schedulePhotoExport();
    });
    profileActions.append(clearProfile);
    profileFieldsContainer.hidden = true;
    exportControls.append(profileNote, profileActions, profileFieldsContainer);

    const parameterLabels: Readonly<Record<keyof PhotoStyle, string>> = {
      exposure: "Exposure",
      contrast: "Contrast",
      saturation: "Saturation",
      vibrance: "Vibrance",
      warmth: "Warmth",
      shadows: "Shadows",
      highlights: "Highlights",
      localContrast: "Local contrast",
    };
    const styleInputs = new Map<
      keyof PhotoStyle,
      { input: HTMLInputElement; output: HTMLOutputElement }
    >();

    const formatParameterValue = (key: keyof PhotoStyle, value: number): string => {
      if (key === "localContrast") {
        return value.toFixed(2);
      }
      if (value > 0) {
        return `+${value.toFixed(2)}`;
      }
      return value.toFixed(2);
    };

    const settingsMatchSaved = (): boolean =>
      JSON.stringify(edits.preview.style) === JSON.stringify(activeSavedPhotoSettings);

    const updatePresetStatus = (): void => {
      presetStatus.textContent = settingsMatchSaved()
        ? "Using saved default"
        : "Unsaved session adjustments";
    };

    const syncTuneControls = (): void => {
      strengthInput.value = String(edits.preview.style.strength);
      strengthOutput.textContent = `${edits.preview.style.strength}%`;
      for (const key of Object.keys(PHOTO_STYLE_RANGES) as (keyof PhotoStyle)[]) {
        const control = styleInputs.get(key);
        if (control) {
          control.input.value = String(edits.preview.style.style[key]);
          control.output.textContent = formatParameterValue(
            key,
            edits.preview.style.style[key],
          );
        }
      }
      filmControls.hidden = !edits.preview.style.film;
      for (const [key, slider] of filmInputs) slider.value = String(edits.preview.style.film?.[key] ?? 0);
      updatePresetStatus();
    };

    const strengthRow = document.createElement("label");
    strengthRow.className = "tune-row";
    strengthRow.htmlFor = "photo-strength";
    const strengthName = document.createElement("span");
    strengthName.textContent = "Strength";
    const strengthInput = document.createElement("input");
    strengthInput.id = "photo-strength";
    strengthInput.type = "range";
    strengthInput.min = "0";
    strengthInput.max = "100";
    strengthInput.step = "1";
    strengthInput.setAttribute("aria-label", "Style strength");
    const strengthOutput = document.createElement("output");
    strengthOutput.htmlFor = strengthInput.id;
    const strengthReset = document.createElement("button");
    strengthReset.type = "button";
    strengthReset.className = "tune-reset";
    strengthReset.textContent = "Reset";
    strengthReset.setAttribute("aria-label", "Reset style strength");
    strengthRow.append(strengthName, strengthInput, strengthOutput);
    const strengthActions = document.createElement("div");
    strengthActions.className = "tune-row-actions";
    strengthActions.append(strengthReset);
    tuneControls.append(strengthRow, strengthActions);

    strengthInput.addEventListener("input", () => {
      edits.preview.style.strength = strengthInput.valueAsNumber;
      strengthOutput.textContent = `${edits.preview.style.strength}%`;
      updatePresetStatus();
      renderPreview();
    });
    strengthReset.addEventListener("click", () => {
      edits.preview.style.strength = activeSavedPhotoSettings.strength;
      syncTuneControls();
      renderPreview();
    });

    for (const key of Object.keys(PHOTO_STYLE_RANGES) as (keyof PhotoStyle)[]) {
      const [minimum, maximum] = PHOTO_STYLE_RANGES[key];
      const row = document.createElement("label");
      row.className = "tune-row";
      row.htmlFor = `photo-${key}`;
      const name = document.createElement("span");
      name.textContent = parameterLabels[key];
      const input = document.createElement("input");
      input.id = `photo-${key}`;
      input.type = "range";
      input.min = String(minimum);
      input.max = String(maximum);
      input.step = key === "localContrast" ? "0.01" : "0.01";
      input.setAttribute("aria-label", parameterLabels[key]);
      const output = document.createElement("output");
      output.htmlFor = input.id;
      const reset = document.createElement("button");
      reset.type = "button";
      reset.className = "tune-reset";
      reset.textContent = "Reset";
      reset.setAttribute("aria-label", `Reset ${parameterLabels[key].toLowerCase()}`);
      row.append(name, input, output);
      const actions = document.createElement("div");
      actions.className = "tune-row-actions";
      actions.append(reset);
      tuneControls.append(row, actions);
      styleInputs.set(key, { input, output });

      input.addEventListener("input", () => {
        edits.preview.style.style[key] = input.valueAsNumber;
        output.textContent = formatParameterValue(key, input.valueAsNumber);
        updatePresetStatus();
        renderPreview();
      });
      reset.addEventListener("click", () => {
        edits.preview.style.style[key] = activeSavedPhotoSettings.style[key];
        syncTuneControls();
        renderPreview();
      });
    }

    const presetActions = document.createElement("div");
    presetActions.className = "preset-actions";
    const resetAll = document.createElement("button");
    resetAll.type = "button";
    resetAll.textContent = "Reset all";
    const savePreset = document.createElement("button");
    savePreset.type = "button";
    savePreset.className = "save-default";
    savePreset.textContent = "Save as default";
    const presetStatus = document.createElement("p");
    presetStatus.className = "preset-status";
    presetStatus.setAttribute("aria-live", "polite");
    presetActions.append(resetAll);
    workspace.presetPreferences.append(savePreset);
    tuneControls.append(presetActions, presetStatus);

    resetAll.addEventListener("click", () => {
      edits.preview.style = clonePhotoStyleSettings(activeSavedPhotoSettings);
      lookSelect.value = "custom";
      syncTuneControls();
      renderPreview();
    });
    bindSaveDefault(savePreset, edits, updatePresetStatus);

    const aspectSelect = document.createElement("select");
    aspectSelect.id = "photo-crop-aspect";
    aspectSelect.setAttribute("aria-label", "Crop aspect ratio");
    for (const aspect of [
      "original",
      "free",
      "1:1",
      "4:5",
      "9:16",
      "16:9",
    ] as CropAspect[]) {
      const option = document.createElement("option");
      option.value = aspect;
      option.textContent = CROP_ASPECT_LABELS[aspect];
      aspectSelect.append(option);
    }

    const straighteningInput = document.createElement("input");
    straighteningInput.type = "range";
    straighteningInput.min = "-45";
    straighteningInput.max = "45";
    straighteningInput.step = "0.1";
    straighteningInput.setAttribute("aria-label", "Fine straightening degrees");
    const straighteningOutput = document.createElement("output");
    straighteningOutput.textContent = "0.0°";

    const zoomInput = document.createElement("input");
    zoomInput.type = "range";
    zoomInput.min = "0.1";
    zoomInput.max = "1";
    zoomInput.step = "0.01";
    zoomInput.setAttribute("aria-label", "Crop zoom");
    const zoomOutput = document.createElement("output");
    zoomOutput.textContent = "100%";

    const rotationRow = document.createElement("div");
    rotationRow.className = "crop-action-row";
    const rotateLeft = document.createElement("button");
    rotateLeft.type = "button";
    rotateLeft.textContent = "Rotate left";
    const rotateRight = document.createElement("button");
    rotateRight.type = "button";
    rotateRight.textContent = "Rotate right";
    rotationRow.append(rotateLeft, rotateRight);

    const positionRow = document.createElement("div");
    positionRow.className = "crop-action-row";
    const positionButtons = [
      ["Left", -0.05, 0],
      ["Right", 0.05, 0],
      ["Up", 0, -0.05],
      ["Down", 0, 0.05],
    ] as const;
    for (const [label, deltaX, deltaY] of positionButtons) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.setAttribute("aria-label", `Move crop ${label.toLowerCase()}`);
      button.addEventListener("click", () => {
        edits.preview.geometry.crop = {
          ...edits.preview.geometry.crop,
          x: edits.preview.geometry.crop.x + deltaX,
          y: edits.preview.geometry.crop.y + deltaY,
        };
        syncCropControls();
        renderPreview();
      });
      positionRow.append(button);
    }

    const cropActions = document.createElement("div");
    cropActions.className = "crop-action-row";
    const resetGeometry = document.createElement("button");
    resetGeometry.type = "button";
    resetGeometry.textContent = "Reset";
    const autoAlign = document.createElement("button");
    autoAlign.type = "button";
    autoAlign.textContent = "Auto align";
    const undoAutoAlign = document.createElement("button");
    undoAutoAlign.type = "button";
    undoAutoAlign.textContent = "Undo auto align";
    undoAutoAlign.disabled = true;
    const cancelGeometry = document.createElement("button");
    cancelGeometry.type = "button";
    cancelGeometry.textContent = "Cancel";
    const applyGeometry = document.createElement("button");
    applyGeometry.type = "button";
    applyGeometry.className = "crop-apply";
    applyGeometry.textContent = "Apply";
    cropActions.append(
      resetGeometry,
      autoAlign,
      undoAutoAlign,
      cancelGeometry,
      applyGeometry,
    );

    const cropGrid = document.createElement("div");
    cropGrid.className = "crop-grid";
    const aspectLabel = document.createElement("label");
    aspectLabel.htmlFor = aspectSelect.id;
    aspectLabel.textContent = "Aspect";
    const straightLabel = document.createElement("label");
    straightLabel.htmlFor = straighteningInput.id = "photo-straightening";
    straightLabel.textContent = "Straighten";
    const zoomLabel = document.createElement("label");
    zoomLabel.htmlFor = zoomInput.id = "photo-crop-zoom";
    zoomLabel.textContent = "Zoom";
    straightLabel.append(straighteningInput, straighteningOutput);
    zoomLabel.append(zoomInput, zoomOutput);
    cropGrid.append(
      aspectLabel,
      aspectSelect,
      straightLabel,
      zoomLabel,
      rotationRow,
      positionRow,
      cropActions,
    );
    cropControls.append(cropGrid);

    const syncCropControls = (): void => {
      aspectSelect.value = edits.preview.geometry.aspect;
      straighteningInput.value = String(edits.preview.geometry.straighteningDegrees);
      straighteningOutput.textContent =
        `${edits.preview.geometry.straighteningDegrees.toFixed(1)}°`;
      zoomInput.value = String(edits.preview.geometry.crop.scale);
      zoomOutput.textContent = `${Math.round(edits.preview.geometry.crop.scale * 100)}%`;
      undoAutoAlign.disabled = !edits.preview.alignmentUndo;
    };

    const alignmentStatus = document.createElement("p");
    alignmentStatus.setAttribute("role", "status");
    alignmentStatus.hidden = true;
    cropControls.append(alignmentStatus);
    const reportAlignment = (message: string): void => {
      alignmentStatus.hidden = false;
      alignmentStatus.textContent = message;
    };
    const invalidateAlignment = (): void => {
      edits.invalidatePendingEdit();
      autoAlign.disabled = false;
      alignmentStatus.hidden = true;
    };

    aspectSelect.addEventListener("change", () => {
      invalidateAlignment();
      edits.preview.geometry = setCropAspect(
        edits.preview.geometry,
        aspectSelect.value as CropAspect,
      );
      syncCropControls();
      renderPreview();
    });

    straighteningInput.addEventListener("input", () => {
      invalidateAlignment();
      edits.preview.geometry.straighteningDegrees = clampStraightening(
        straighteningInput.valueAsNumber,
      );
      straighteningOutput.textContent =
        `${edits.preview.geometry.straighteningDegrees.toFixed(1)}°`;
      renderPreview();
    });

    zoomInput.addEventListener("input", () => {
      invalidateAlignment();
      edits.preview.geometry.crop.scale = zoomInput.valueAsNumber;
      zoomOutput.textContent = `${Math.round(edits.preview.geometry.crop.scale * 100)}%`;
      renderPreview();
    });

    rotateLeft.addEventListener("click", () => {
      invalidateAlignment();
      edits.preview.geometry = rotatePhotoGeometry(edits.preview.geometry, false);
      syncCropControls();
      renderPreview();
    });
    rotateRight.addEventListener("click", () => {
      invalidateAlignment();
      edits.preview.geometry = rotatePhotoGeometry(edits.preview.geometry, true);
      syncCropControls();
      renderPreview();
    });

    resetGeometry.addEventListener("click", () => {
      invalidateAlignment();
      edits.preview.geometry = createPhotoGeometry();
      edits.preview.alignmentUndo = null;
      syncCropControls();
      renderPreview();
      reportAlignment("Geometry reset to the oriented source.");
    });
    autoAlign.addEventListener("click", async () => {
      if (!workspace.cropping) return;
      const isCurrent = edits.beginAsyncEdit("crop", () => manager === exportManager);
      autoAlign.disabled = true;
      try {
        const tilt = await analyzeOrientedPhotoTilt(decoded.image);
        if (!isCurrent()) return;
        if (!tilt.applied) {
          reportAlignment(
            `Auto align not applied: ${tilt.reason}`,
          );
          return;
        }
        edits.preview.alignmentUndo = clonePhotoGeometry(edits.preview.geometry);
        edits.preview.geometry.straighteningDegrees = tilt.angle;
        syncCropControls();
        renderPreview();
        reportAlignment(
          `Auto align applied (${tilt.angle.toFixed(1)}°, ${(tilt.confidence * 100).toFixed(0)}% confidence).`,
        );
      } catch {
        if (isCurrent()) reportAlignment("The photo could not be analyzed for alignment.");
      } finally {
        if (isCurrent()) autoAlign.disabled = false;
      }
    });
    undoAutoAlign.addEventListener("click", () => {
      const undo = edits.preview.alignmentUndo;
      if (!undo) return;
      invalidateAlignment();
      edits.preview.geometry = undo;
      edits.preview.alignmentUndo = null;
      syncCropControls();
      renderPreview();
      reportAlignment("Automatic alignment undone.");
    });
    cancelGeometry.addEventListener("click", () => workspace.closeEdit("crop"));
    applyGeometry.addEventListener("click", () => workspace.closeEdit("crop", true));

    const pointerPositions = new Map<number, { x: number; y: number }>();
    let pinchDistance = 0;
    canvas.addEventListener("pointerdown", (event) => {
      if (!workspace.cropping) {
        return;
      }
      canvas.setPointerCapture(event.pointerId);
      pointerPositions.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointerPositions.size === 2) {
        const [first, second] = [...pointerPositions.values()];
        pinchDistance = Math.hypot(second.x - first.x, second.y - first.y);
      }
    });
    canvas.addEventListener("pointermove", (event) => {
      if (!workspace.cropping || !pointerPositions.has(event.pointerId)) {
        return;
      }
      const previous = pointerPositions.get(event.pointerId);
      if (!previous) {
        return;
      }
      pointerPositions.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointerPositions.size === 2) {
        const [first, second] = [...pointerPositions.values()];
        const distance = Math.hypot(second.x - first.x, second.y - first.y);
        if (pinchDistance > 0) {
          invalidateAlignment();
          edits.preview.geometry.crop.scale = Math.min(
            1,
            Math.max(0.1, edits.preview.geometry.crop.scale * (distance / pinchDistance)),
          );
          pinchDistance = distance;
          syncCropControls();
          renderPreview();
        }
      } else {
        const bounds = canvas.getBoundingClientRect();
        const scale = Math.min(bounds.width / canvas.width, bounds.height / canvas.height);
        invalidateAlignment();
        edits.preview.geometry.crop.x += (event.clientX - previous.x) / (canvas.width * scale);
        edits.preview.geometry.crop.y += (event.clientY - previous.y) / (canvas.height * scale);
        syncCropControls();
        renderPreview();
      }
    });
    const releasePointer = (event: PointerEvent): void => {
      pointerPositions.delete(event.pointerId);
      pinchDistance = 0;
    };
    canvas.addEventListener("pointerup", releasePointer);
    canvas.addEventListener("pointercancel", releasePointer);
    canvas.addEventListener("lostpointercapture", releasePointer);

    syncCropControls();
    syncTuneControls();

    const setComparison = (active: boolean): void => {
      comparingOriginal = active;
      compareButton.setAttribute("aria-pressed", String(active));
      compareButton.classList.toggle("is-active", active);
      renderPreview();
    };

    compareButton.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      compareButton.setPointerCapture(event.pointerId);
      setComparison(true);
    });
    compareButton.addEventListener("pointerup", () => setComparison(false));
    compareButton.addEventListener("pointercancel", () => setComparison(false));
    compareButton.addEventListener("lostpointercapture", () => setComparison(false));

    compareButton.addEventListener("keydown", (event) => {
      if (event.key === " " || event.key === "Enter") {
        event.preventDefault();
        setComparison(true);
      }
    });
    compareButton.addEventListener("keyup", (event) => {
      if (event.key === " " || event.key === "Enter") {
        event.preventDefault();
        setComparison(false);
      }
    });
    compareButton.addEventListener("blur", () => { if (comparingOriginal) setComparison(false); });

    mountEditor({ preview: canvas }, edits, schedulePhotoExport, {
      crop: syncCropControls,
      tune: () => { lookSelect.value = "custom"; syncTuneControls(); },
    }, (tool) => {
      if (tool === "crop") {
        invalidateAlignment();
        pointerPositions.clear();
        pinchDistance = 0;
      }
      if (comparingOriginal) setComparison(false);
      else renderPreview();
    });

    canvas.addEventListener("webglcontextlost", () => {
      setStatus("Graphics context lost. Waiting for the browser to restore it.", true);
    });
    canvas.addEventListener("webglcontextrestored", () => {
      setStatus("Graphics context restored.");
      updateGeometryPreview();
      renderPreview();
    });

  } catch (error) {
    if (manager === exportManager) {
      setStatus(
        error instanceof Error ? error.message : "The photo preview could not start.",
        true,
      );
    }
  }
}

async function setupVideoEditor(session: MediaSession): Promise<void> {
  const manager = exportManager;
  const [presetLoad] = await Promise.all([presetLoadPromise, pendingPresetSave]);
  if (manager !== exportManager) {
    return;
  }
  if (!presetLoaded) {
    activeSavedPhotoSettings = clonePhotoStyleSettings(presetLoad.settings);
    presetLoaded = true;
  }
  const edits = new EditorEdits(activeSavedPhotoSettings);

  const canvas = document.createElement("canvas");
  canvas.className = "photo-preview";
  canvas.setAttribute("aria-label", `Styled preview of ${session.name}`);

  let adapter: VideoSessionAdapter;
  try {
    adapter = new VideoSessionAdapter(session.blob, session.name);
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Video playback is unavailable.", true);
    return;
  }
  activeVideoAdapter = adapter;
  adapter.video.className = "video-playback";
  adapter.video.setAttribute("aria-label", `Local playback of ${session.name}`);

  const compareButton = document.createElement("button");
  compareButton.type = "button";
  compareButton.className = "compare-original";
  compareButton.textContent = "Hold to see original";
  compareButton.setAttribute("aria-pressed", "false");

  const { crop: cropControls, tune: tuneControls } = workspace;
  tuneControls.append(compareButton);

  const videoWarning = detectVideoDynamicRangeWarning(session.name, session.type);
  const scheduleVideoExport = (): void => {
    const { style, geometry } = edits.snapshot();
    schedulePreparedExport(session, (source, signal, onProgress) =>
      exportVideoToMp4(source, { style, geometry, onProgress }, signal),
      videoWarning ? "Ready to share. " + videoWarning : undefined,
    );
  };

  try {
    await adapter.waitForReady();
    if (manager !== exportManager) {
      adapter.dispose();
      return;
    }
  } catch (error) {
    if (manager === exportManager) {
      setStatus(error instanceof Error ? error.message : "The video could not be decoded.", true);
    }
    adapter.dispose();
    if (activeVideoAdapter === adapter) activeVideoAdapter = null;
    return;
  }

  const renderer = new WebGlPhotoRenderer(canvas);
  activePhotoRenderer = renderer;
  let geometryCanvas = document.createElement("canvas");
  let comparingOriginal = false;

  const renderPreview = (): void => {
    try {
      if (adapter.video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
        return;
      }
      const maximumTextureSize = renderer.getMaximumTextureSize();
      drawPhotoGeometryToCanvas(
        adapter.video,
        { width: adapter.video.videoWidth, height: adapter.video.videoHeight },
        edits.preview.geometry,
        geometryCanvas,
        Math.min(1200, maximumTextureSize),
      );
      canvas.width = geometryCanvas.width;
      canvas.height = geometryCanvas.height;
      renderer.setSource(geometryCanvas, geometryCanvas.width, geometryCanvas.height);
      if (!renderer.render({
        ...edits.preview.style,
        comparingOriginal,
      })) {
        setStatus("The video preview could not be rendered.", true);
      }
    } catch (error) {
      setStatus(
        error instanceof Error ? error.message : "The video frame could not be rendered.",
        true,
      );
    }
  };

  const parameterLabels: Readonly<Record<keyof PhotoStyle, string>> = {
    exposure: "Exposure",
    contrast: "Contrast",
    saturation: "Saturation",
    vibrance: "Vibrance",
    warmth: "Warmth",
    shadows: "Shadows",
    highlights: "Highlights",
    localContrast: "Local contrast",
  };
  const styleInputs = new Map<
    keyof PhotoStyle,
    { input: HTMLInputElement; output: HTMLOutputElement }
  >();

  const formatParameterValue = (key: keyof PhotoStyle, value: number): string => {
    if (key === "localContrast") {
      return value.toFixed(2);
    }
    return value > 0 ? `+${value.toFixed(2)}` : value.toFixed(2);
  };

  const settingsMatchSaved = (): boolean =>
    JSON.stringify(edits.preview.style) === JSON.stringify(activeSavedPhotoSettings);

  const presetStatus = document.createElement("p");
  presetStatus.className = "preset-status";
  presetStatus.setAttribute("aria-live", "polite");
  const updatePresetStatus = (): void => {
    presetStatus.textContent = settingsMatchSaved()
      ? "Using saved default"
      : "Unsaved session adjustments";
  };
  const strengthRow = document.createElement("label");
  strengthRow.className = "tune-row";
  strengthRow.htmlFor = "video-strength";
  strengthRow.append(document.createTextNode("Strength"));
  const strengthInput = document.createElement("input");
  strengthInput.id = "video-strength";
  strengthInput.type = "range";
  strengthInput.min = "0";
  strengthInput.max = "100";
  strengthInput.step = "1";
  strengthInput.setAttribute("aria-label", "Style strength");
  const strengthOutput = document.createElement("output");
  strengthOutput.htmlFor = strengthInput.id;
  const strengthReset = document.createElement("button");
  strengthReset.type = "button";
  strengthReset.className = "tune-reset";
  strengthReset.textContent = "Reset";
  strengthRow.append(strengthInput, strengthOutput);
  const strengthActions = document.createElement("div");
  strengthActions.className = "tune-row-actions";
  strengthActions.append(strengthReset);
  tuneControls.append(strengthRow, strengthActions);

  const syncTuneControls = (): void => {
    strengthInput.value = String(edits.preview.style.strength);
    strengthOutput.textContent = `${edits.preview.style.strength}%`;
    for (const key of Object.keys(PHOTO_STYLE_RANGES) as (keyof PhotoStyle)[]) {
      const control = styleInputs.get(key);
      if (control) {
        control.input.value = String(edits.preview.style.style[key]);
        control.output.textContent = formatParameterValue(
          key,
          edits.preview.style.style[key],
        );
      }
    }
    updatePresetStatus();
  };

  strengthInput.addEventListener("input", () => {
    edits.preview.style.strength = strengthInput.valueAsNumber;
    syncTuneControls();
    renderPreview();
  });
  strengthReset.addEventListener("click", () => {
    edits.preview.style.strength = activeSavedPhotoSettings.strength;
    syncTuneControls();
    renderPreview();
  });

  for (const key of Object.keys(PHOTO_STYLE_RANGES) as (keyof PhotoStyle)[]) {
    const [minimum, maximum] = PHOTO_STYLE_RANGES[key];
    const row = document.createElement("label");
    row.className = "tune-row";
    row.htmlFor = `video-${key}`;
    row.append(document.createTextNode(parameterLabels[key]));
    const input = document.createElement("input");
    input.id = `video-${key}`;
    input.type = "range";
    input.min = String(minimum);
    input.max = String(maximum);
    input.step = "0.01";
    input.setAttribute("aria-label", parameterLabels[key]);
    const output = document.createElement("output");
    output.htmlFor = input.id;
    row.append(input, output);
    const reset = document.createElement("button");
    reset.type = "button";
    reset.className = "tune-reset";
    reset.textContent = "Reset";
    reset.setAttribute("aria-label", `Reset ${parameterLabels[key].toLowerCase()}`);
    const actions = document.createElement("div");
    actions.className = "tune-row-actions";
    actions.append(reset);
    tuneControls.append(row, actions);
    styleInputs.set(key, { input, output });
    input.addEventListener("input", () => {
      edits.preview.style.style[key] = input.valueAsNumber;
      syncTuneControls();
      renderPreview();
    });
    reset.addEventListener("click", () => {
      edits.preview.style.style[key] = activeSavedPhotoSettings.style[key];
      syncTuneControls();
      renderPreview();
    });
  }

  const presetActions = document.createElement("div");
  presetActions.className = "preset-actions";
  const resetAll = document.createElement("button");
  resetAll.type = "button";
  resetAll.textContent = "Reset all";
  const savePreset = document.createElement("button");
  savePreset.type = "button";
  savePreset.className = "save-default";
  savePreset.textContent = "Save as default";
  presetActions.append(resetAll);
  workspace.presetPreferences.append(savePreset);
  tuneControls.append(presetActions, presetStatus);

  resetAll.addEventListener("click", () => {
    edits.preview.style = clonePhotoStyleSettings(activeSavedPhotoSettings);
    syncTuneControls();
    renderPreview();
  });
  bindSaveDefault(savePreset, edits, updatePresetStatus);

  const aspectSelect = document.createElement("select");
  aspectSelect.id = "video-crop-aspect";
  aspectSelect.setAttribute("aria-label", "Crop aspect ratio");
  for (const aspect of ["original", "free", "1:1", "4:5", "9:16", "16:9"] as CropAspect[]) {
    const option = document.createElement("option");
    option.value = aspect;
    option.textContent = CROP_ASPECT_LABELS[aspect];
    aspectSelect.append(option);
  }
  const straighteningInput = document.createElement("input");
  straighteningInput.type = "range";
  straighteningInput.min = "-45";
  straighteningInput.max = "45";
  straighteningInput.step = "0.1";
  straighteningInput.setAttribute("aria-label", "Fine straightening degrees");
  const straighteningOutput = document.createElement("output");
  const zoomInput = document.createElement("input");
  zoomInput.type = "range";
  zoomInput.min = "0.1";
  zoomInput.max = "1";
  zoomInput.step = "0.01";
  zoomInput.setAttribute("aria-label", "Crop zoom");
  const zoomOutput = document.createElement("output");

  const rotationRow = document.createElement("div");
  rotationRow.className = "crop-action-row";
  const rotateLeft = document.createElement("button");
  rotateLeft.type = "button";
  rotateLeft.textContent = "Rotate left";
  const rotateRight = document.createElement("button");
  rotateRight.type = "button";
  rotateRight.textContent = "Rotate right";
  rotationRow.append(rotateLeft, rotateRight);

  const positionRow = document.createElement("div");
  positionRow.className = "crop-action-row";
  for (const [label, deltaX, deltaY] of [
    ["Left", -0.05, 0],
    ["Right", 0.05, 0],
    ["Up", 0, -0.05],
    ["Down", 0, 0.05],
  ] as const) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", () => {
      edits.preview.geometry.crop = {
        ...edits.preview.geometry.crop,
        x: edits.preview.geometry.crop.x + deltaX,
        y: edits.preview.geometry.crop.y + deltaY,
      };
      syncCropControls();
      renderPreview();
    });
    positionRow.append(button);
  }

  const cropActions = document.createElement("div");
  cropActions.className = "crop-action-row";
  const resetGeometry = document.createElement("button");
  resetGeometry.type = "button";
  resetGeometry.textContent = "Reset";
  const cancelGeometry = document.createElement("button");
  cancelGeometry.type = "button";
  cancelGeometry.textContent = "Cancel";
  const applyGeometry = document.createElement("button");
  applyGeometry.type = "button";
  applyGeometry.className = "crop-apply";
  applyGeometry.textContent = "Apply";
  cropActions.append(resetGeometry, cancelGeometry, applyGeometry);

  const cropGrid = document.createElement("div");
  cropGrid.className = "crop-grid";
  const aspectLabel = document.createElement("label");
  aspectLabel.htmlFor = aspectSelect.id;
  aspectLabel.textContent = "Aspect";
  const straightLabel = document.createElement("label");
  straightLabel.htmlFor = straighteningInput.id = "video-straightening";
  straightLabel.textContent = "Straighten";
  const zoomLabel = document.createElement("label");
  zoomLabel.htmlFor = zoomInput.id = "video-crop-zoom";
  zoomLabel.textContent = "Zoom";
  straightLabel.append(straighteningInput, straighteningOutput);
  zoomLabel.append(zoomInput, zoomOutput);
  cropGrid.append(
    aspectLabel,
    aspectSelect,
    straightLabel,
    zoomLabel,
    rotationRow,
    positionRow,
    cropActions,
  );
  cropControls.append(cropGrid);

  const syncCropControls = (): void => {
    aspectSelect.value = edits.preview.geometry.aspect;
    straighteningInput.value = String(edits.preview.geometry.straighteningDegrees);
    straighteningOutput.textContent =
      `${edits.preview.geometry.straighteningDegrees.toFixed(1)}°`;
    zoomInput.value = String(edits.preview.geometry.crop.scale);
    zoomOutput.textContent = `${Math.round(edits.preview.geometry.crop.scale * 100)}%`;
  };

  aspectSelect.addEventListener("change", () => {
    edits.preview.geometry = setCropAspect(
      edits.preview.geometry,
      aspectSelect.value as CropAspect,
    );
    syncCropControls();
    renderPreview();
  });
  straighteningInput.addEventListener("input", () => {
    edits.preview.geometry.straighteningDegrees = clampStraightening(
      straighteningInput.valueAsNumber,
    );
    syncCropControls();
    renderPreview();
  });
  zoomInput.addEventListener("input", () => {
    edits.preview.geometry.crop.scale = zoomInput.valueAsNumber;
    syncCropControls();
    renderPreview();
  });
  rotateLeft.addEventListener("click", () => {
    edits.preview.geometry = rotatePhotoGeometry(edits.preview.geometry, false);
    syncCropControls();
    renderPreview();
  });
  rotateRight.addEventListener("click", () => {
    edits.preview.geometry = rotatePhotoGeometry(edits.preview.geometry, true);
    syncCropControls();
    renderPreview();
  });
  resetGeometry.addEventListener("click", () => {
    edits.preview.geometry = createPhotoGeometry();
    syncCropControls();
    renderPreview();
  });
  cancelGeometry.addEventListener("click", () => workspace.closeEdit("crop"));
  applyGeometry.addEventListener("click", () => workspace.closeEdit("crop", true));

  const setComparison = (active: boolean): void => {
    comparingOriginal = active;
    compareButton.setAttribute("aria-pressed", String(active));
    compareButton.classList.toggle("is-active", active);
    renderPreview();
  };
  compareButton.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    compareButton.setPointerCapture(event.pointerId);
    setComparison(true);
  });
  compareButton.addEventListener("pointerup", () => setComparison(false));
  compareButton.addEventListener("pointercancel", () => setComparison(false));
  compareButton.addEventListener("lostpointercapture", () => setComparison(false));

  adapter.video.addEventListener("play", () => {
    adapter.startFrameRendering(renderPreview);
  });
  adapter.video.addEventListener("pause", () => {
    adapter.stopFrameRendering();
  });
  adapter.video.addEventListener("seeked", () => {
    renderPreview();
  });
  adapter.video.addEventListener("error", () => {
    setStatus("The video could not be decoded during playback.", true);
  });
  canvas.addEventListener("webglcontextlost", () => {
    setStatus("Graphics context lost. Waiting for the browser to restore it.", true);
  });
  canvas.addEventListener("webglcontextrestored", () => {
    setStatus("Graphics context restored.");
    renderPreview();
  });

  syncCropControls();
  syncTuneControls();
  renderPreview();
  mountEditor({ preview: canvas, playback: adapter.video }, edits, scheduleVideoExport, {
    crop: syncCropControls,
    tune: syncTuneControls,
  }, () => {
    if (comparingOriginal) setComparison(false);
    else renderPreview();
  });
}

function releaseSession(): void {
  exportManager.invalidate();
  exportManager = new ExportManager();
  retryExport = null;
  activePhotoRenderer?.dispose();
  activePhotoRenderer = null;
  activeVideoAdapter?.dispose();
  activeVideoAdapter = null;
}

function showSession(session: MediaSession): void {
  releaseSession();
  activeSessionId = session.id;
  workspace.show(session.name);
  setStatus("Loading media...");
  updateActionButtons();
  const setup = session.type.startsWith("image/") ? setupPhotoEditor : setupVideoEditor;
  const manager = exportManager;
  void setup(session).catch((error: unknown) => {
    if (manager === exportManager) {
      setStatus(error instanceof Error ? error.message : "The media preview could not start.", true);
    }
  });
  workspace.replaceLocation(import.meta.env.BASE_URL + "session/" + session.id);
}

async function restoreSession(): Promise<void> {
  const id = parseSessionId(location.pathname);
  if (!id) {
    return;
  }
  changingSession = true;
  updateActionButtons();
  setStatus("Restoring media...");
  try {
    const session = await getSession(id);
    if (!session) {
      setStatus("This media session was discarded or is no longer stored.", true);
      workspace.replaceLocation(import.meta.env.BASE_URL);
      return;
    }
    try {
      await cleanupAbandonedSessions(id);
    } catch {
      // Cleanup is best-effort.
    }
    showSession(session);
  } catch (error) {
    setStatus(storageErrorMessage(error), true);
  } finally {
    changingSession = false;
    updateActionButtons();
  }
}

chooseButton.addEventListener("click", () => input.click());
replaceButton.addEventListener("click", () => input.click());

const autoAlignPreference = document.querySelector<HTMLInputElement>("#auto-align-import")!;
autoAlignPreference.checked = isAutoAlignEnabled();
autoAlignPreference.addEventListener("change", () => {
  setAutoAlignEnabled(autoAlignPreference.checked);
});

input.addEventListener("change", async () => {
  const file = input.files?.item(0);
  if (!file || changingSession) return;
  changingSession = true;
  updateActionButtons();
  setStatus("Importing media...");
  try {
    showSession(await importMediaFile(file));
  } catch (error) {
    setStatus(storageErrorMessage(error), true);
  } finally {
    changingSession = false;
    input.value = "";
    updateActionButtons();
  }
});

discardButton.addEventListener("click", async () => {
  if (!activeSessionId || changingSession) return;
  changingSession = true;
  updateActionButtons();
  try {
    await discardSession(activeSessionId);
    releaseSession();
    activeSessionId = null;
    workspace.hide();
    setStatus("Media session discarded.");
    workspace.replaceLocation(import.meta.env.BASE_URL);
  } catch (error) {
    setStatus(storageErrorMessage(error), true);
  } finally {
    changingSession = false;
    updateActionButtons();
    (activeSessionId ? discardButton : chooseButton).focus();
  }
});

cancelExportButton.addEventListener("click", () => {
  exportManager.cancel();
  updateActionButtons();
  setStatus("Export cancelled.");
  retryExportButton.focus();
});
retryExportButton.addEventListener("click", () => retryExport?.());

shareButton.addEventListener("click", async () => {
  const manager = exportManager;
  const { revision } = manager.getState();
  const preparedFile = getShareableFile();
  if (!preparedFile) return;
  if (!canSharePreparedFile(preparedFile)) {
    setStatus("This browser cannot share the prepared file. Your session is still here.", true);
    return;
  }
  if (!manager.startShare()) return;
  sharing = true;
  updateActionButtons();
  const isCurrentShare = (): boolean =>
    manager === exportManager && manager.getState().revision === revision;
  try {
    await navigator.share({ files: [preparedFile], title: preparedFile.name });
    if (!isCurrentShare()) return;
    manager.finishShare();
    setStatus("Share complete.");
  } catch (error) {
    if (!isCurrentShare()) return;
    if (error instanceof DOMException && error.name === "AbortError") {
      manager.finishShare();
      setStatus("Share cancelled.");
    } else {
      const message = "Sharing failed. Try Share again.";
      manager.failShare(message);
      setStatus(message, true);
    }
  } finally {
    sharing = false;
    updateActionButtons();
    if (document.activeElement === document.body && !shareButton.disabled) shareButton.focus();
  }
});

window.addEventListener("beforeunload", releaseSession);
void restoreSession();
updateActionButtons();

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, {
    scope: import.meta.env.BASE_URL,
  });
}
