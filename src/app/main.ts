import "./styles.css";
import { EditorEdits, type EditTool } from "./editor-edits";
import { straightenCrop, turnCrop } from "./crop-interaction";
import { CropSurface } from "./crop-surface";
import { bindVideoPlayback } from "./video-playback";
import { bindTune } from "./tune-controls";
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
import { decodePhoto, drawPhotoDestination, renderPhotoToBlob } from "../photo/photo-export";
import {
  clonePhotoStyleSettings,
  createDefaultStyleSettings,
} from "../photo/style-config";
import { DESTINATION_PROFILES, type ExportAspect, type PhotoExportProfile } from "../photo/export-profile";
import { readDefaultPreset, writeDefaultPreset } from "../core/preset-store";
import {
  CROP_ASPECT_LABELS,
  clampStraightening,
  clonePhotoGeometry,
  createPhotoGeometry,
  drawPhotoGeometryToCanvas,
  getNaturalCropSize,
  resolveCropRect,
  setCropRect,
  type PhotoGeometry,
  type Size,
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
  media: { preview: HTMLCanvasElement; playback?: HTMLElement; cropSurface?: CropSurface; comparison: HTMLButtonElement },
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

function bindSaveDefault(edits: EditorEdits): void {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "workspace-button";
  button.textContent = "Save as default";
  workspace.presetPreferences.append(button);
  const manager = exportManager;
  button.addEventListener("click", () => {
    const settings = edits.snapshot().style;
    button.disabled = true;
    pendingPresetSave = pendingPresetSave.then(async () => {
      try {
        await writeDefaultPreset(settings);
        activeSavedPhotoSettings = settings;
        if (manager === exportManager) {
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

function bindCropTool(
  canvas: HTMLCanvasElement,
  sourceSize: Size,
  edits: EditorEdits,
  renderPreview: () => void,
  isCurrentSession: () => boolean,
  analyzeAlignment?: () => ReturnType<typeof analyzeOrientedPhotoTilt>,
) {
  const cropControls = workspace.crop;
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

  const button = (label: string): HTMLButtonElement => {
    const control = document.createElement("button");
    control.type = "button";
    control.textContent = label;
    return control;
  };
  const rotateRight = button("Rotate 90°");
  const resetGeometry = button("Reset");
  const autoAlign = button("Auto align");
  const undoAutoAlign = button("Undo");
  undoAutoAlign.setAttribute("aria-label", "Undo auto align");
  const cancelGeometry = button("Cancel");
  const applyGeometry = button("Apply");
  applyGeometry.className = "crop-apply";

  const cropActions = document.createElement("div");
  cropActions.className = "crop-action-row photo-crop-footer";
  cropActions.append(cancelGeometry, applyGeometry);

  const cropOptions = document.createElement("div");
  cropOptions.className = "photo-crop-options";
  const formatRow = document.createElement("div");
  formatRow.className = "crop-action-row";
  formatRow.append(aspectSelect, rotateRight, resetGeometry);
  const straightLabel = document.createElement("label");
  straightLabel.className = "photo-crop-angle";
  straightLabel.htmlFor = straighteningInput.id = "photo-straightening";
  straightLabel.textContent = "Straighten";
  straighteningOutput.htmlFor.add(straighteningInput.id);
  straightLabel.append(straighteningOutput, straighteningInput);
  const alignRow = document.createElement("div");
  alignRow.className = "crop-action-row";
  alignRow.append(autoAlign, undoAutoAlign);
  cropOptions.append(formatRow, straightLabel);
  if (analyzeAlignment) cropOptions.append(alignRow);
  cropControls.append(cropOptions, cropActions);

  const syncCropControls = (): void => {
    aspectSelect.value = edits.preview.geometry.aspect;
    straighteningInput.value = String(edits.preview.geometry.straighteningDegrees);
    straighteningOutput.value = `${edits.preview.geometry.straighteningDegrees.toFixed(1)}°`;
    undoAutoAlign.disabled = !edits.preview.alignmentUndo;
  };

  const alignmentStatus = document.createElement("p");
  alignmentStatus.setAttribute("role", "status");
  alignmentStatus.hidden = true;
  if (analyzeAlignment) cropOptions.append(alignmentStatus);
  const reportAlignment = (message: string): void => {
    alignmentStatus.hidden = false;
    alignmentStatus.textContent = message;
  };
  const invalidateAlignment = (): void => {
    edits.invalidatePendingEdit();
    autoAlign.disabled = false;
    alignmentStatus.hidden = true;
  };

  let angleBaseline: PhotoGeometry | null = null;
  let cropRenderFrame = 0;
  const drawCropMode = (): void => {
    cancelAnimationFrame(cropRenderFrame);
    cropRenderFrame = 0;
    if (!workspace.cropping || !isCurrentSession()) return;
    renderPreview();
    cropSurface.show(edits.preview.geometry);
  };
  const stopCropInput = (): void => {
    angleBaseline = null;
    cropSurface.stopGesture();
    invalidateAlignment();
  };
  const cropSurface = new CropSurface(canvas, sourceSize, (rect) => {
    const current = resolveCropRect(sourceSize, edits.preview.geometry);
    if (Math.abs(current.x - rect.x) < 1e-6 && Math.abs(current.y - rect.y) < 1e-6 &&
        Math.abs(current.width - rect.width) < 1e-6 && Math.abs(current.height - rect.height) < 1e-6) return;
    edits.preview.geometry = setCropRect(sourceSize, edits.preview.geometry, rect);
    cropSurface.show(edits.preview.geometry);
  }, () => {
    angleBaseline = null;
    invalidateAlignment();
  });

  aspectSelect.addEventListener("change", () => {
    stopCropInput();
    edits.preview.geometry = setCropAspect(edits.preview.geometry, aspectSelect.value as CropAspect, sourceSize);
    syncCropControls();
    if (cropRenderFrame) drawCropMode();
    else cropSurface.show(edits.preview.geometry);
  });

  straighteningInput.addEventListener("input", () => {
    cropSurface.stopGesture();
    invalidateAlignment();
    angleBaseline ??= edits.preview.geometry;
    edits.preview.geometry = straightenCrop(sourceSize, angleBaseline, clampStraightening(straighteningInput.valueAsNumber));
    syncCropControls();
    if (!cropRenderFrame) cropRenderFrame = requestAnimationFrame(drawCropMode);
  });
  straighteningInput.addEventListener("change", () => { angleBaseline = null; });

  rotateRight.addEventListener("click", () => {
    stopCropInput();
    edits.preview.geometry = turnCrop(sourceSize, edits.preview.geometry);
    syncCropControls();
    drawCropMode();
  });

  resetGeometry.addEventListener("click", () => {
    stopCropInput();
    edits.preview.geometry = createPhotoGeometry();
    edits.preview.alignmentUndo = null;
    syncCropControls();
    drawCropMode();
  });
  if (analyzeAlignment) autoAlign.addEventListener("click", async () => {
    if (!workspace.cropping) return;
    stopCropInput();
    const isCurrent = edits.beginAsyncEdit("crop", isCurrentSession);
    autoAlign.disabled = true;
    try {
      const tilt = await analyzeAlignment();
      if (!isCurrent()) return;
      if (!tilt.applied) {
        reportAlignment(
          `Auto align not applied: ${tilt.reason}`,
        );
        return;
      }
      edits.preview.alignmentUndo = clonePhotoGeometry(edits.preview.geometry);
      edits.preview.geometry = straightenCrop(sourceSize, edits.preview.geometry, tilt.angle);
      syncCropControls();
      drawCropMode();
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
    stopCropInput();
    edits.preview.geometry = undo;
    edits.preview.alignmentUndo = null;
    syncCropControls();
    drawCropMode();
    reportAlignment("Automatic alignment undone.");
  });
  cancelGeometry.addEventListener("click", () => workspace.closeEdit("crop"));
  applyGeometry.addEventListener("click", () => workspace.closeEdit("crop", true));


  return {
    surface: cropSurface,
    open() {
      syncCropControls();
      drawCropMode();
    },
    redraw: drawCropMode,
    close() {
      stopCropInput();
      cropSurface.hide();
      cancelAnimationFrame(cropRenderFrame);
      cropRenderFrame = 0;
    },
  };
}

function bindComparison(
  renderComparison: (active: boolean) => void,
): { button: HTMLButtonElement; clear: () => boolean } {
  const compareButton = document.createElement("button");
  compareButton.type = "button";
  compareButton.className = "compare-original";
  compareButton.textContent = "Hold to see original";
  compareButton.setAttribute("aria-pressed", "false");
  let comparingOriginal = false;
  const setComparison = (active: boolean): void => {
    if (comparingOriginal === active) return;
    comparingOriginal = active;
    compareButton.setAttribute("aria-pressed", String(active));
    compareButton.classList.toggle("is-active", active);
    renderComparison(active);
  };

  compareButton.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary || event.button !== 0) return;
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

  return {
    button: compareButton,
    clear() {
      if (!comparingOriginal) return false;
      setComparison(false);
      return true;
    },
  };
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
    const previewGeometryCanvas = document.createElement("canvas");
    const destinationCanvas = document.createElement("canvas");
    const sourceSize = { width: decoded.width, height: decoded.height };

    const updateGeometryPreview = (): void => {
      drawPhotoGeometryToCanvas(
        decoded.image,
        sourceSize,
        edits.preview.geometry,
        previewGeometryCanvas,
        Math.min(1200, maximumTextureSize),
        workspace.cropping ? "full" : "crop",
      );
      const source = exportProfile && !workspace.cropping ? destinationCanvas : previewGeometryCanvas;
      if (source === destinationCanvas && exportProfile) {
        drawPhotoDestination(previewGeometryCanvas, source,
          getNaturalCropSize(sourceSize, edits.preview.geometry), exportProfile, Math.min(1200, maximumTextureSize));
      }
      canvas.width = source.width;
      canvas.height = source.height;
      renderer.setSource(source, source.width, source.height);
    };

    let comparingOriginal = false;
    const renderPreview = (): void => {
      updateGeometryPreview();
      if (!renderer.render({
        ...edits.preview.style,
        sharpening: workspace.cropping || comparingOriginal ? undefined : exportProfile?.sharpening,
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
      renderPreview();
      schedulePhotoExport();
    };
    profileAspect.addEventListener("change", changeProfile);
    for (const field of profileInputs.values()) field.addEventListener("change", changeProfile);

    const destinationLabel = document.createElement("label");
    destinationLabel.textContent = "Destination profile";
    const destination = document.createElement("select");
    destination.add(new Option("Use current crop", ""));
    destination.add(new Option("Snapchat", "snapchat"));
    destination.add(new Option("Instagram", "instagram"));
    destinationLabel.append(destination);

    const advanced = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "Advanced settings";
    advanced.append(summary, profileFieldsContainer);
    advanced.hidden = true;
    destination.addEventListener("change", () => {
      const key = destination.value as keyof typeof DESTINATION_PROFILES | "";
      exportProfile = key ? { ...DESTINATION_PROFILES[key] } : undefined;
      advanced.hidden = !exportProfile;
      if (!exportProfile) advanced.open = false;
      syncProfile();
      renderPreview();
      schedulePhotoExport();
    });
    exportControls.append(destinationLabel, advanced);

    const syncTuneControls = bindTune(workspace.tune, edits, () => activeSavedPhotoSettings, renderPreview, true);
    bindSaveDefault(edits);

    const cropTool = bindCropTool(
      canvas, sourceSize, edits, renderPreview, () => manager === exportManager,
      () => analyzeOrientedPhotoTilt(decoded.image),
    );
    syncTuneControls();
    const comparison = bindComparison((active) => {
    comparingOriginal = active;
      renderPreview();
    });

    mountEditor({ preview: canvas, comparison: comparison.button, cropSurface: cropTool.surface }, edits, schedulePhotoExport, {
      crop: cropTool.open,
      tune: syncTuneControls,
    }, (tool) => {
      if (tool === "crop") cropTool.close();
      if (!comparison.clear()) renderPreview();
    });

    canvas.addEventListener("webglcontextlost", () => {
      setStatus("Graphics context lost. Waiting for the browser to restore it.", true);
    });
    canvas.addEventListener("webglcontextrestored", () => {
      setStatus("Graphics context restored.");
      if (workspace.cropping) cropTool.redraw();
      else renderPreview();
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
  const geometryCanvas = document.createElement("canvas");
  const sourceSize = { width: adapter.video.videoWidth, height: adapter.video.videoHeight };
  let comparingOriginal = false;

  const renderPreview = (): void => {
    try {
      if (renderer.isContextLost() || adapter.video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
        return;
      }
      const maximumTextureSize = renderer.getMaximumTextureSize();
      drawPhotoGeometryToCanvas(
        adapter.video,
        sourceSize,
        edits.preview.geometry,
        geometryCanvas,
        Math.min(1200, maximumTextureSize),
        workspace.cropping ? "full" : "crop",
      );
      if (canvas.width !== geometryCanvas.width) canvas.width = geometryCanvas.width;
      if (canvas.height !== geometryCanvas.height) canvas.height = geometryCanvas.height;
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

  const syncTuneControls = bindTune(workspace.tune, edits, () => activeSavedPhotoSettings, renderPreview, false);
  bindSaveDefault(edits);

  const cropTool = bindCropTool(canvas, sourceSize, edits, renderPreview, () => manager === exportManager);
  const comparison = bindComparison((active) => {
    comparingOriginal = active;
    renderPreview();
  });

  const playback = bindVideoPlayback(adapter, renderPreview, setStatus);
  canvas.addEventListener("webglcontextlost", () => {
    setStatus("Graphics context lost. Waiting for the browser to restore it.", true);
  }, { signal: adapter.signal });
  canvas.addEventListener("webglcontextrestored", () => {
    setStatus("Graphics context restored.");
    if (workspace.cropping) cropTool.redraw();
    else renderPreview();
  }, { signal: adapter.signal });

  syncTuneControls();
  renderPreview();
  mountEditor({ preview: canvas, comparison: comparison.button, playback: playback.element, cropSurface: cropTool.surface }, edits, scheduleVideoExport, {
    crop: () => {
      playback.setCropping(true);
      cropTool.open();
    },
    tune: syncTuneControls,
  }, (tool) => {
    if (tool === "crop") {
      cropTool.close();
      playback.setCropping(false);
    }
    if (!comparison.clear()) renderPreview();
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
