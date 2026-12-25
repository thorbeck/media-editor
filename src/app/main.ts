import "./styles.css";
import { EmblaButton, embla } from "@thorbeck/embla";
import {
  cleanupAbandonedSessions,
  discardSession,
  getSession,
} from "../core/media-session-store";
import { importMediaFile, parseSessionId, storageErrorMessage } from "../core/media-import";
import { ExportManager, type ExportSource } from "../core/export-manager";
import { GpuRendererError, WebGlPhotoRenderer } from "../photo/photo-renderer";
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

embla.register(EmblaButton);

const input = document.querySelector<HTMLInputElement>("#media-input");
const status = document.querySelector<HTMLElement>("#import-status");
const editor = document.querySelector<HTMLElement>("#editor-region");
const discardButton = document.querySelector<HTMLElement>("#discard-media");
const shareButton = document.querySelector<HTMLElement>("#share-media");
const saveButton = document.querySelector<HTMLElement>("#save-media");
const cancelExportButton = document.querySelector<HTMLElement>("#cancel-export");

let activeSessionId: string | null = null;
let activeObjectUrl: string | null = null;
const temporaryDownloadUrls = new Set<string>();
let exportManager = new ExportManager();
let activePhotoSettings = createDefaultStyleSettings();
let activeSavedPhotoSettings = createDefaultStyleSettings();
let activePhotoRenderer: WebGlPhotoRenderer | null = null;
let activeVideoAdapter: VideoSessionAdapter | null = null;
let presetLoaded = false;
const presetLoadPromise = readDefaultPreset();
let activePhotoGeometry = createPhotoGeometry();
let activePhotoExportProfile: PhotoExportProfile | undefined;
let cropEditSnapshot = createPhotoGeometry();
let autoAlignUndoGeometry = createPhotoGeometry();
let autoAlignApplied = false;

function setControlDisabled(control: HTMLElement | null, disabled: boolean): void {
  if (!control) {
    return;
  }
  if (control instanceof HTMLButtonElement) {
    control.disabled = disabled;
    return;
  }
  control.toggleAttribute("disabled", disabled);
}

function setStatus(message: string, isError = false): void {
  if (!status) {
    return;
  }
  status.textContent = message;
  status.dataset.kind = isError ? "error" : "status";
}

function releaseActiveObjectUrl(): void {
  if (activeObjectUrl) {
    URL.revokeObjectURL(activeObjectUrl);
    activeObjectUrl = null;
  }
}

function releaseTemporaryDownloadUrls(): void {
  for (const url of temporaryDownloadUrls) {
    URL.revokeObjectURL(url);
  }
  temporaryDownloadUrls.clear();
}

function isShareApiAvailable(): boolean {
  return typeof navigator.share === "function";
}

function updateActionButtons(): void {
  const exportState = exportManager.getState();
  const canSave = exportState.preparedFile !== null && exportState.phase !== "preparing";
  const canShareNow =
    isShareApiAvailable() &&
    exportState.phase === "ready" &&
    exportState.preparedFile !== null;

  if (shareButton) {
    shareButton.hidden = !isShareApiAvailable();
    setControlDisabled(shareButton, !canShareNow);
  }
  if (saveButton) {
    setControlDisabled(saveButton, !canSave);
  }
  if (cancelExportButton) {
    cancelExportButton.hidden = exportState.phase !== "preparing";
  }
}

function invalidatePreparedExport(): void {
  exportManager.invalidate();
  updateActionButtons();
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

function installPhotoExport(source: {
  blob: Blob;
  name: string;
  type: string;
  lastModified?: number;
}, sessionId: string): void {
  exportManager = new ExportManager(async (exportSource) => {
    const settings = clonePhotoStyleSettings(activePhotoSettings);
    const profile = activePhotoExportProfile ? { ...activePhotoExportProfile } : undefined;
    const styledBlob = await renderPhotoToBlob(
      exportSource.blob,
      settings,
      clonePhotoGeometry(activePhotoGeometry),
      profile,
    );
    if (activeSessionId !== sessionId) {
      throw new GpuRendererError("The media session changed.");
    }
    return createStyledPhotoFile(exportSource, styledBlob);
  });
  exportManager.schedule(
    createExportSource(source),
    250,
    (state) => {
      if (activeSessionId !== sessionId) {
        return;
      }
      updateActionButtons();
      if (state.phase === "ready") {
        setStatus("Export is ready. Share or save the latest photo.");
      } else if (state.phase === "error") {
        setStatus(state.errorMessage ?? "The photo could not be exported.", true);
      }
    },
  );
  updateActionButtons();
}

function canSharePreparedFile(file: File): boolean {
  if (!isShareApiAvailable()) {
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

function downloadPreparedFile(file: File): void {
  const objectUrl = URL.createObjectURL(file);
  temporaryDownloadUrls.add(objectUrl);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = file.name;
  link.rel = "noopener";
  link.style.display = "none";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => {
    URL.revokeObjectURL(objectUrl);
    temporaryDownloadUrls.delete(objectUrl);
  }, 0);
}

async function setupPhotoEditor(
  session: {
    id: string;
    blob: Blob;
    name: string;
    type: string;
    lastModified?: number;
  },
): Promise<void> {
  if (!editor) {
    return;
  }
  const presetLoad = await presetLoadPromise;
  if (activeSessionId !== session.id) {
    return;
  }
  if (!presetLoaded) {
    activeSavedPhotoSettings = clonePhotoStyleSettings(presetLoad.settings);
    presetLoaded = true;
  }
  activePhotoSettings = clonePhotoStyleSettings(activeSavedPhotoSettings);
  activePhotoExportProfile = undefined;
  activePhotoGeometry = createPhotoGeometry();
  cropEditSnapshot = createPhotoGeometry();
  autoAlignUndoGeometry = createPhotoGeometry();
  autoAlignApplied = false;
  if (presetLoad.warning) {
    setStatus(presetLoad.warning, true);
  }
  activePhotoRenderer?.dispose();
  activePhotoRenderer = null;

  const canvas = document.createElement("canvas");
  canvas.className = "photo-preview";
  canvas.setAttribute("aria-label", `Styled preview of ${session.name}`);

  const controls = document.createElement("div");
  controls.className = "preview-controls";

  const compareButton = document.createElement("button");
  compareButton.type = "button";
  compareButton.className = "compare-original";
  compareButton.textContent = "Hold to see original";
  compareButton.setAttribute("aria-pressed", "false");

  const tunePanel = document.createElement("details");
  tunePanel.className = "tune-panel";
  const tuneSummary = document.createElement("summary");
  tuneSummary.textContent = "Tune";
  const tuneControls = document.createElement("div");
  tuneControls.className = "tune-controls";
  tunePanel.append(tuneSummary, tuneControls);

  const cropPanel = document.createElement("details");
  cropPanel.className = "crop-panel";
  const cropSummary = document.createElement("summary");
  cropSummary.textContent = "Crop";
  const cropControls = document.createElement("div");
  cropControls.className = "crop-controls";
  cropPanel.append(cropSummary, cropControls);

  const exportPanel = document.createElement("details");
  exportPanel.className = "crop-panel";
  const exportSummary = document.createElement("summary");
  exportSummary.textContent = "Destination export";
  const exportControls = document.createElement("div");
  exportControls.className = "crop-controls";
  exportPanel.append(exportSummary, exportControls);
  controls.append(compareButton, cropPanel, tunePanel, exportPanel);
  editor.replaceChildren(canvas, controls);

  try {
    const decoded = await decodePhoto(session.blob);
    if (activeSessionId !== session.id) {
      return;
    }
    if (isAutoAlignEnabled()) {
      const tilt = await analyzeOrientedPhotoTilt(decoded.image);
      if (activeSessionId !== session.id) {
        return;
      }
      if (tilt.applied) {
        autoAlignUndoGeometry = clonePhotoGeometry(activePhotoGeometry);
        activePhotoGeometry.straighteningDegrees = tilt.angle;
        cropEditSnapshot = clonePhotoGeometry(activePhotoGeometry);
        autoAlignApplied = true;
        setStatus(
          `Auto align applied (${tilt.angle.toFixed(1)}°, ${(tilt.confidence * 100).toFixed(0)}% confidence).`,
        );
      }
    }
    const renderer = new WebGlPhotoRenderer(canvas);
    activePhotoRenderer = renderer;
    const maximumTextureSize = renderer.getMaximumTextureSize();
    let previewGeometryCanvas = document.createElement("canvas");

    const updateGeometryPreview = (): void => {
      drawPhotoGeometryToCanvas(
        decoded.image,
        { width: decoded.width, height: decoded.height },
        activePhotoGeometry,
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
        ...activePhotoSettings,
        comparingOriginal,
      })) {
        setStatus("The photo preview could not be rendered.", true);
      }
    };

    renderPreview();

    const scheduleCurrentExport = (): void => {
      exportManager.invalidate();
      renderPreview();
      const source = {
        blob: session.blob,
        name: session.name,
        type: session.type,
        lastModified: session.lastModified ?? Date.now(),
      };
      exportManager.schedule(
        createExportSource(source),
        250,
        (state) => {
          if (activeSessionId !== session.id) {
            return;
          }
          updateActionButtons();
          if (state.phase === "ready") {
            setStatus("Export is ready. Share or save the latest photo.");
          } else if (state.phase === "error") {
            setStatus(state.errorMessage ?? "The photo could not be exported.", true);
          }
        },
      );
      updateActionButtons();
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
        if (!activePhotoSettings.film) return;
        activePhotoSettings.film[key] = slider.valueAsNumber;
        updatePresetStatus();
        scheduleCurrentExport();
      });
    }
    lookSelect.addEventListener("change", () => {
      if (lookSelect.value === "custom") return;
      activePhotoSettings = lookSelect.value === "neutral"
        ? { style: { ...NEUTRAL_PHOTO_STYLE }, strength: 100 }
        : clonePhotoStyleSettings(FILM_PRESETS[lookSelect.value].settings);
      syncTuneControls();
      scheduleCurrentExport();
    });

    const profileNote = document.createElement("p");
    profileNote.textContent = "Prepare a centered crop for a destination, then use Share or Save. The share sheet chooses the receiving app.";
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
      if (!activePhotoExportProfile) return;
      profileAspect.value = activePhotoExportProfile.aspect;
      for (const [key, field] of profileInputs) field.value = String(activePhotoExportProfile[key]);
    };
    const changeProfile = (): void => {
      if (!activePhotoExportProfile) return;
      activePhotoExportProfile.aspect = profileAspect.value as ExportAspect;
      for (const [key, , min, max] of profileFields) {
        const field = profileInputs.get(key)!;
        if (!Number.isFinite(field.valueAsNumber)) {
          field.value = String(activePhotoExportProfile[key]);
          continue;
        }
        const value = key === "width" || key === "height" ? Math.round(field.valueAsNumber) : field.valueAsNumber;
        activePhotoExportProfile[key] = Math.min(max, Math.max(min, value));
        field.value = String(activePhotoExportProfile[key]);
      }
      scheduleCurrentExport();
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
        activePhotoExportProfile = { ...DESTINATION_PROFILES[destination] };
        profileFieldsContainer.hidden = false;
        syncProfile();
        scheduleCurrentExport();
      });
      profileActions.append(button);
    }
    const clearProfile = document.createElement("button");
    clearProfile.type = "button";
    clearProfile.textContent = "Use current crop";
    clearProfile.addEventListener("click", () => {
      activePhotoExportProfile = undefined;
      profileFieldsContainer.hidden = true;
      scheduleCurrentExport();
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
      JSON.stringify(activePhotoSettings) === JSON.stringify(activeSavedPhotoSettings);

    const updatePresetStatus = (): void => {
      presetStatus.textContent = settingsMatchSaved()
        ? "Using saved default"
        : "Unsaved session adjustments";
    };

    const syncTuneControls = (): void => {
      strengthInput.value = String(activePhotoSettings.strength);
      strengthOutput.textContent = `${activePhotoSettings.strength}%`;
      for (const key of Object.keys(PHOTO_STYLE_RANGES) as (keyof PhotoStyle)[]) {
        const control = styleInputs.get(key);
        if (control) {
          control.input.value = String(activePhotoSettings.style[key]);
          control.output.textContent = formatParameterValue(
            key,
            activePhotoSettings.style[key],
          );
        }
      }
      filmControls.hidden = !activePhotoSettings.film;
      for (const [key, slider] of filmInputs) slider.value = String(activePhotoSettings.film?.[key] ?? 0);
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
      activePhotoSettings.strength = strengthInput.valueAsNumber;
      strengthOutput.textContent = `${activePhotoSettings.strength}%`;
      updatePresetStatus();
      scheduleCurrentExport();
    });
    strengthReset.addEventListener("click", () => {
      activePhotoSettings.strength = activeSavedPhotoSettings.strength;
      syncTuneControls();
      scheduleCurrentExport();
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
        activePhotoSettings.style[key] = input.valueAsNumber;
        output.textContent = formatParameterValue(key, input.valueAsNumber);
        updatePresetStatus();
        scheduleCurrentExport();
      });
      reset.addEventListener("click", () => {
        activePhotoSettings.style[key] = activeSavedPhotoSettings.style[key];
        syncTuneControls();
        scheduleCurrentExport();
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
    presetActions.append(resetAll, savePreset);
    tuneControls.append(presetActions, presetStatus);

    resetAll.addEventListener("click", () => {
      activePhotoSettings = clonePhotoStyleSettings(activeSavedPhotoSettings);
      lookSelect.value = "custom";
      syncTuneControls();
      scheduleCurrentExport();
      setStatus("Session adjustments reset to the saved default.");
    });
    savePreset.addEventListener("click", async () => {
      savePreset.disabled = true;
      const settingsToSave = clonePhotoStyleSettings(activePhotoSettings);
      try {
        await writeDefaultPreset(settingsToSave);
        activeSavedPhotoSettings = clonePhotoStyleSettings(settingsToSave);
        syncTuneControls();
        if (settingsMatchSaved()) {
          setStatus("Current adjustments saved as the default.");
        } else {
          setStatus("The saved snapshot is now the default. New session adjustments remain unsaved.");
        }
      } catch {
        setStatus("The default preset could not be saved.", true);
      } finally {
        savePreset.disabled = false;
      }
    });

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
        activePhotoGeometry.crop = {
          ...activePhotoGeometry.crop,
          x: activePhotoGeometry.crop.x + deltaX,
          y: activePhotoGeometry.crop.y + deltaY,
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
    const autoAlignSetting = document.createElement("label");
    autoAlignSetting.className = "auto-align-setting";
    const autoAlignSettingInput = document.createElement("input");
    autoAlignSettingInput.type = "checkbox";
    autoAlignSettingInput.checked = isAutoAlignEnabled();
    autoAlignSettingInput.setAttribute(
      "aria-label",
      "Enable automatic photo alignment",
    );
    autoAlignSetting.append(
      autoAlignSettingInput,
      document.createTextNode(" Auto align on photo import"),
    );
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
    cropControls.append(autoAlignSetting, cropGrid);

    const syncCropControls = (): void => {
      aspectSelect.value = activePhotoGeometry.aspect;
      straighteningInput.value = String(activePhotoGeometry.straighteningDegrees);
      straighteningOutput.textContent =
        `${activePhotoGeometry.straighteningDegrees.toFixed(1)}°`;
      zoomInput.value = String(activePhotoGeometry.crop.scale);
      zoomOutput.textContent = `${Math.round(activePhotoGeometry.crop.scale * 100)}%`;
      undoAutoAlign.disabled = !autoAlignApplied;
    };

    autoAlignSettingInput.addEventListener("change", () => {
      setAutoAlignEnabled(autoAlignSettingInput.checked);
      setStatus(
        autoAlignSettingInput.checked
          ? "Automatic photo alignment enabled."
          : "Automatic photo alignment disabled.",
      );
    });

    cropPanel.addEventListener("toggle", () => {
      if (cropPanel.open) {
        cropEditSnapshot = clonePhotoGeometry(activePhotoGeometry);
        syncCropControls();
      }
    });

    aspectSelect.addEventListener("change", () => {
      activePhotoGeometry = setCropAspect(
        activePhotoGeometry,
        aspectSelect.value as CropAspect,
      );
      syncCropControls();
      renderPreview();
    });

    straighteningInput.addEventListener("input", () => {
      activePhotoGeometry.straighteningDegrees = clampStraightening(
        straighteningInput.valueAsNumber,
      );
      straighteningOutput.textContent =
        `${activePhotoGeometry.straighteningDegrees.toFixed(1)}°`;
      renderPreview();
    });

    zoomInput.addEventListener("input", () => {
      activePhotoGeometry.crop.scale = zoomInput.valueAsNumber;
      zoomOutput.textContent = `${Math.round(activePhotoGeometry.crop.scale * 100)}%`;
      renderPreview();
    });

    rotateLeft.addEventListener("click", () => {
      activePhotoGeometry = rotatePhotoGeometry(activePhotoGeometry, false);
      syncCropControls();
      renderPreview();
    });
    rotateRight.addEventListener("click", () => {
      activePhotoGeometry = rotatePhotoGeometry(activePhotoGeometry, true);
      syncCropControls();
      renderPreview();
    });

    resetGeometry.addEventListener("click", () => {
      activePhotoGeometry = createPhotoGeometry();
      autoAlignUndoGeometry = createPhotoGeometry();
      autoAlignApplied = false;
      syncCropControls();
      renderPreview();
      scheduleCurrentExport();
      setStatus("Geometry reset to the oriented source.");
    });
    autoAlign.addEventListener("click", async () => {
      autoAlign.disabled = true;
      try {
        const tilt = await analyzeOrientedPhotoTilt(decoded.image);
        if (activeSessionId !== session.id) {
          return;
        }
        if (!tilt.applied) {
          setStatus(
            `Auto align not applied: ${tilt.reason}`,
          );
          return;
        }
        autoAlignUndoGeometry = clonePhotoGeometry(activePhotoGeometry);
        activePhotoGeometry.straighteningDegrees = tilt.angle;
        cropEditSnapshot = clonePhotoGeometry(activePhotoGeometry);
        autoAlignApplied = true;
        syncCropControls();
        renderPreview();
        scheduleCurrentExport();
        setStatus(
          `Auto align applied (${tilt.angle.toFixed(1)}°, ${(tilt.confidence * 100).toFixed(0)}% confidence).`,
        );
      } catch {
        setStatus("The photo could not be analyzed for alignment.", true);
      } finally {
        autoAlign.disabled = false;
      }
    });
    undoAutoAlign.addEventListener("click", () => {
      if (!autoAlignApplied) {
        return;
      }
      activePhotoGeometry = clonePhotoGeometry(autoAlignUndoGeometry);
      cropEditSnapshot = clonePhotoGeometry(activePhotoGeometry);
      autoAlignApplied = false;
      syncCropControls();
      renderPreview();
      scheduleCurrentExport();
      setStatus("Automatic alignment undone.");
    });
    cancelGeometry.addEventListener("click", () => {
      activePhotoGeometry = clonePhotoGeometry(cropEditSnapshot);
      syncCropControls();
      renderPreview();
      cropPanel.open = false;
      setStatus("Crop changes cancelled.");
    });
    applyGeometry.addEventListener("click", () => {
      cropEditSnapshot = clonePhotoGeometry(activePhotoGeometry);
      cropPanel.open = false;
      scheduleCurrentExport();
      setStatus("Crop geometry applied.");
    });

    const pointerPositions = new Map<number, { x: number; y: number }>();
    let pinchDistance = 0;
    canvas.addEventListener("pointerdown", (event) => {
      if (!cropPanel.open) {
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
      if (!cropPanel.open || !pointerPositions.has(event.pointerId)) {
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
          activePhotoGeometry.crop.scale = Math.min(
            1,
            Math.max(0.1, activePhotoGeometry.crop.scale * (distance / pinchDistance)),
          );
          pinchDistance = distance;
          syncCropControls();
          renderPreview();
        }
      } else {
        const bounds = canvas.getBoundingClientRect();
        activePhotoGeometry.crop.x += (event.clientX - previous.x) / bounds.width;
        activePhotoGeometry.crop.y += (event.clientY - previous.y) / bounds.height;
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

    syncCropControls();
    syncTuneControls();
    installPhotoExport(session, session.id);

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
    compareButton.addEventListener("blur", () => setComparison(false));

    canvas.addEventListener("webglcontextlost", () => {
      setStatus("Graphics context lost. Waiting for the browser to restore it.", true);
    });
    canvas.addEventListener("webglcontextrestored", () => {
      setStatus("Graphics context restored.");
      updateGeometryPreview();
      renderPreview();
    });

  } catch (error) {
    if (activeSessionId === session.id) {
      setStatus(
        error instanceof Error ? error.message : "The photo preview could not start.",
        true,
      );
    }
  }
}

async function setupVideoEditor(
  session: {
    id: string;
    blob: Blob;
    name: string;
    type: string;
    lastModified?: number;
  },
): Promise<void> {
  if (!editor) {
    return;
  }
  const presetLoad = await presetLoadPromise;
  if (activeSessionId !== session.id) {
    return;
  }
  if (!presetLoaded) {
    activeSavedPhotoSettings = clonePhotoStyleSettings(presetLoad.settings);
    presetLoaded = true;
  }
  activePhotoSettings = clonePhotoStyleSettings(activeSavedPhotoSettings);
  activePhotoGeometry = createPhotoGeometry();
  cropEditSnapshot = createPhotoGeometry();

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

  const controls = document.createElement("div");
  controls.className = "preview-controls";
  const compareButton = document.createElement("button");
  compareButton.type = "button";
  compareButton.className = "compare-original";
  compareButton.textContent = "Hold to see original";
  compareButton.setAttribute("aria-pressed", "false");

  const tunePanel = document.createElement("details");
  tunePanel.className = "tune-panel";
  const tuneSummary = document.createElement("summary");
  tuneSummary.textContent = "Tune";
  const tuneControls = document.createElement("div");
  tuneControls.className = "tune-controls";
  tunePanel.append(tuneSummary, tuneControls);

  const cropPanel = document.createElement("details");
  cropPanel.className = "crop-panel";
  const cropSummary = document.createElement("summary");
  cropSummary.textContent = "Crop";
  const cropControls = document.createElement("div");
  cropControls.className = "crop-controls";
  cropPanel.append(cropSummary, cropControls);
  controls.append(compareButton, cropPanel, tunePanel);
  editor.replaceChildren(canvas, adapter.video, controls);

  exportManager = new ExportManager(async (exportSource, signal, onProgress) =>
    exportVideoToMp4(
      exportSource,
      {
        style: clonePhotoStyleSettings(activePhotoSettings),
        geometry: clonePhotoGeometry(activePhotoGeometry),
        onProgress,
      },
      signal,
    ),
  );

  const scheduleVideoExport = (): void => {
    exportManager.invalidate();
    exportManager.schedule(
      createExportSource(session),
      250,
      (state) => {
        if (activeSessionId !== session.id) {
          return;
        }
        updateActionButtons();
        if (state.phase === "ready") {
          setStatus("MP4 export is ready. Share or save the latest video.");
        } else if (state.phase === "error") {
          setStatus(state.errorMessage ?? "The video could not be exported.", true);
        }
      },
        (progress) => {
          setStatus(`Encoding MP4: ${Math.round(progress * 100)}%`);
          updateActionButtons();
        },
    );
    updateActionButtons();
  };
  updateActionButtons();

  try {
    await adapter.waitForReady();
    if (activeSessionId !== session.id) {
      adapter.dispose();
      return;
    }
  } catch (error) {
    if (activeSessionId === session.id) {
      setStatus(error instanceof Error ? error.message : "The video could not be decoded.", true);
    }
    adapter.dispose();
    activeVideoAdapter = null;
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
        activePhotoGeometry,
        geometryCanvas,
        Math.min(1200, maximumTextureSize),
      );
      canvas.width = geometryCanvas.width;
      canvas.height = geometryCanvas.height;
      renderer.setSource(geometryCanvas, geometryCanvas.width, geometryCanvas.height);
      if (!renderer.render({
        ...activePhotoSettings,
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
    JSON.stringify(activePhotoSettings) === JSON.stringify(activeSavedPhotoSettings);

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
    strengthInput.value = String(activePhotoSettings.strength);
    strengthOutput.textContent = `${activePhotoSettings.strength}%`;
    for (const key of Object.keys(PHOTO_STYLE_RANGES) as (keyof PhotoStyle)[]) {
      const control = styleInputs.get(key);
      if (control) {
        control.input.value = String(activePhotoSettings.style[key]);
        control.output.textContent = formatParameterValue(
          key,
          activePhotoSettings.style[key],
        );
      }
    }
    updatePresetStatus();
  };

  strengthInput.addEventListener("input", () => {
    activePhotoSettings.strength = strengthInput.valueAsNumber;
    syncTuneControls();
    renderPreview();
    scheduleVideoExport();
  });
  strengthReset.addEventListener("click", () => {
    activePhotoSettings.strength = activeSavedPhotoSettings.strength;
    syncTuneControls();
    renderPreview();
    scheduleVideoExport();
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
      activePhotoSettings.style[key] = input.valueAsNumber;
      syncTuneControls();
      renderPreview();
      scheduleVideoExport();
    });
    reset.addEventListener("click", () => {
      activePhotoSettings.style[key] = activeSavedPhotoSettings.style[key];
      syncTuneControls();
      renderPreview();
      scheduleVideoExport();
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
  presetActions.append(resetAll, savePreset);
  tuneControls.append(presetActions, presetStatus);

  resetAll.addEventListener("click", () => {
    activePhotoSettings = clonePhotoStyleSettings(activeSavedPhotoSettings);
    syncTuneControls();
    renderPreview();
    scheduleVideoExport();
  });
  savePreset.addEventListener("click", async () => {
    savePreset.disabled = true;
    try {
      const settingsToSave = clonePhotoStyleSettings(activePhotoSettings);
      await writeDefaultPreset(settingsToSave);
      activeSavedPhotoSettings = clonePhotoStyleSettings(settingsToSave);
      syncTuneControls();
      setStatus("Current adjustments saved as the default.");
    } catch {
      setStatus("The default preset could not be saved.", true);
    } finally {
      savePreset.disabled = false;
    }
  });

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
      activePhotoGeometry.crop = {
        ...activePhotoGeometry.crop,
        x: activePhotoGeometry.crop.x + deltaX,
        y: activePhotoGeometry.crop.y + deltaY,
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
    aspectSelect.value = activePhotoGeometry.aspect;
    straighteningInput.value = String(activePhotoGeometry.straighteningDegrees);
    straighteningOutput.textContent =
      `${activePhotoGeometry.straighteningDegrees.toFixed(1)}°`;
    zoomInput.value = String(activePhotoGeometry.crop.scale);
    zoomOutput.textContent = `${Math.round(activePhotoGeometry.crop.scale * 100)}%`;
  };

  cropPanel.addEventListener("toggle", () => {
    if (cropPanel.open) {
      cropEditSnapshot = clonePhotoGeometry(activePhotoGeometry);
      syncCropControls();
    }
  });
  aspectSelect.addEventListener("change", () => {
    activePhotoGeometry = setCropAspect(
      activePhotoGeometry,
      aspectSelect.value as CropAspect,
    );
    syncCropControls();
    renderPreview();
    scheduleVideoExport();
  });
  straighteningInput.addEventListener("input", () => {
    activePhotoGeometry.straighteningDegrees = clampStraightening(
      straighteningInput.valueAsNumber,
    );
    syncCropControls();
    renderPreview();
    scheduleVideoExport();
  });
  zoomInput.addEventListener("input", () => {
    activePhotoGeometry.crop.scale = zoomInput.valueAsNumber;
    syncCropControls();
    renderPreview();
    scheduleVideoExport();
  });
  rotateLeft.addEventListener("click", () => {
    activePhotoGeometry = rotatePhotoGeometry(activePhotoGeometry, false);
    syncCropControls();
    renderPreview();
    scheduleVideoExport();
  });
  rotateRight.addEventListener("click", () => {
    activePhotoGeometry = rotatePhotoGeometry(activePhotoGeometry, true);
    syncCropControls();
    renderPreview();
    scheduleVideoExport();
  });
  resetGeometry.addEventListener("click", () => {
    activePhotoGeometry = createPhotoGeometry();
    syncCropControls();
    renderPreview();
    scheduleVideoExport();
  });
  cancelGeometry.addEventListener("click", () => {
    activePhotoGeometry = clonePhotoGeometry(cropEditSnapshot);
    syncCropControls();
    renderPreview();
    cropPanel.open = false;
    scheduleVideoExport();
  });
  applyGeometry.addEventListener("click", () => {
    cropEditSnapshot = clonePhotoGeometry(activePhotoGeometry);
    cropPanel.open = false;
    scheduleVideoExport();
    setStatus("Video geometry applied.");
  });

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
  scheduleVideoExport();
  const dynamicRangeWarning = detectVideoDynamicRangeWarning(session.name, session.type);
  setStatus(dynamicRangeWarning ?? "Video preview uses SDR sRGB rendering.", false);
}

function showSession(session: {
  id: string;
  blob: Blob;
  name: string;
  type: string;
  lastModified?: number;
}): void {
  if (!editor) {
    return;
  }
  activeSessionId = session.id;
  invalidatePreparedExport();
  releaseActiveObjectUrl();
  if (session.type.startsWith("image/")) {
    activeObjectUrl = URL.createObjectURL(session.blob);
  }
  editor.replaceChildren();
  activePhotoRenderer?.dispose();
  activePhotoRenderer = null;
  activeVideoAdapter?.dispose();
  activeVideoAdapter = null;

  if (session.type.startsWith("image/")) {
    activePhotoExportProfile = undefined;
    exportManager = new ExportManager();
    void setupPhotoEditor(session);
  } else {
    exportManager = new ExportManager();
    void setupVideoEditor(session);
  }
  if (discardButton) {
    discardButton.hidden = false;
  }
  updateActionButtons();
  history.replaceState(null, "", `${import.meta.env.BASE_URL}session/${session.id}`);
}

async function restoreSession(): Promise<void> {
  const id = parseSessionId(location.pathname);
  if (!id) {
    return;
  }
  try {
    const session = await getSession(id);
    if (!session) {
      setStatus("This media session was discarded or is no longer stored.", true);
      history.replaceState(null, "", import.meta.env.BASE_URL);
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
  }
}

input?.addEventListener("change", async () => {
  const file = input.files?.item(0);
  if (!file) {
    return;
  }
  input.disabled = true;
  setStatus("Importing media...");
  try {
    const session = await importMediaFile(file);
    showSession(session);
  } catch (error) {
    setStatus(storageErrorMessage(error), true);
  } finally {
    input.disabled = false;
    input.value = "";
  }
});

discardButton?.addEventListener("click", async () => {
  if (!activeSessionId) {
    return;
  }
  const id = activeSessionId;
  setControlDisabled(discardButton, true);
  try {
    await discardSession(id);
    activeVideoAdapter?.dispose();
    activeVideoAdapter = null;
    activePhotoRenderer?.dispose();
    activePhotoRenderer = null;
    releaseActiveObjectUrl();
    releaseTemporaryDownloadUrls();
    invalidatePreparedExport();
    activeSessionId = null;
    if (editor) {
      editor.replaceChildren();
    }
    discardButton.hidden = true;
    if (shareButton) {
      shareButton.hidden = !isShareApiAvailable();
    }
    setStatus("Media session discarded.");
    history.replaceState(null, "", import.meta.env.BASE_URL);
  } catch (error) {
    setStatus(storageErrorMessage(error), true);
  } finally {
    setControlDisabled(discardButton, false);
    updateActionButtons();
  }
});

cancelExportButton?.addEventListener("click", () => {
  exportManager.cancel();
  updateActionButtons();
  setStatus("Video export cancelled.");
});

shareButton?.addEventListener("click", async () => {
  const exportState = exportManager.getState();
  if (exportState.phase !== "ready" || !exportState.preparedFile) {
    return;
  }
  const preparedFile = exportState.preparedFile;
  if (!canSharePreparedFile(preparedFile)) {
    setStatus("File sharing is not available for this file. Use Save instead.");
    return;
  }
  if (!exportManager.startShare()) {
    return;
  }
  updateActionButtons();
  try {
    await navigator.share({
      files: [preparedFile],
      title: preparedFile.name,
    });
    exportManager.finishShare();
    setStatus("Share complete.");
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      exportManager.finishShare();
      setStatus("Share cancelled.");
    } else {
      exportManager.failShare("Sharing failed. Use Save to download the file.");
      setStatus("Sharing failed. Use Save to download the file.", true);
    }
  } finally {
    updateActionButtons();
  }
});

saveButton?.addEventListener("click", () => {
  const exportState = exportManager.getState();
  if (!exportState.preparedFile) {
    return;
  }
  downloadPreparedFile(exportState.preparedFile);
  setStatus("File saved to your downloads.");
});

window.addEventListener("beforeunload", () => {
  activeVideoAdapter?.dispose();
  activeVideoAdapter = null;
  activePhotoRenderer?.dispose();
  activePhotoRenderer = null;
  releaseActiveObjectUrl();
  releaseTemporaryDownloadUrls();
});
void restoreSession();
updateActionButtons();

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, {
    scope: import.meta.env.BASE_URL,
  });
}
