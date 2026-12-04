import "./styles.css";
import {
  cleanupAbandonedSessions,
  discardSession,
  getSession,
} from "./media-session-store";
import { importMediaFile, parseSessionId, storageErrorMessage } from "./media-import";
import { ExportManager, type ExportSource } from "./export-manager";
import { fitWithin, GpuRendererError, WebGlPhotoRenderer } from "./photo-renderer";
import { decodePhoto, renderPhotoToBlob } from "./photo-export";
import {
  createDefaultStyleSettings,
  DEFAULT_PHOTO_STRENGTH,
  type PhotoStyleSettings,
} from "./style-config";

const input = document.querySelector<HTMLInputElement>("#media-input");
const status = document.querySelector<HTMLElement>("#import-status");
const editor = document.querySelector<HTMLElement>("#editor-region");
const discardButton = document.querySelector<HTMLButtonElement>("#discard-media");
const shareButton = document.querySelector<HTMLButtonElement>("#share-media");
const saveButton = document.querySelector<HTMLButtonElement>("#save-media");

let activeSessionId: string | null = null;
let activeObjectUrl: string | null = null;
const temporaryDownloadUrls = new Set<string>();
let exportManager = new ExportManager();
let activePhotoSettings = createDefaultStyleSettings();
let activePhotoRenderer: WebGlPhotoRenderer | null = null;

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
    shareButton.disabled = !canShareNow;
  }
  if (saveButton) {
    saveButton.disabled = !canSave;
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
    const settings = {
      style: { ...activePhotoSettings.style },
      strength: activePhotoSettings.strength,
    } satisfies PhotoStyleSettings;
    const styledBlob = await renderPhotoToBlob(exportSource.blob, settings);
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

async function prepareExportForSession(session: {
  id: string;
  blob: Blob;
  name: string;
  type: string;
  lastModified?: number;
}): Promise<void> {
  const sessionId = session.id;
  setStatus("Preparing export...");
  updateActionButtons();
  await exportManager.prepare(createExportSource(session));
  if (activeSessionId !== sessionId) {
    return;
  }
  const exportState = exportManager.getState();
  updateActionButtons();
  if (exportState.phase === "ready" && exportState.preparedFile) {
    setStatus("Export is ready. Share or save the latest file.");
    return;
  }
  if (exportState.phase === "error") {
    setStatus(exportState.errorMessage ?? "The export could not be prepared.", true);
  }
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
  activePhotoSettings = createDefaultStyleSettings();
  activePhotoRenderer?.dispose();
  activePhotoRenderer = null;

  const canvas = document.createElement("canvas");
  canvas.className = "photo-preview";
  canvas.setAttribute("aria-label", `Styled preview of ${session.name}`);

  const controls = document.createElement("div");
  controls.className = "preview-controls";

  const strengthLabel = document.createElement("label");
  strengthLabel.className = "strength-control";
  strengthLabel.htmlFor = "photo-strength";
  strengthLabel.textContent = "Strength";

  const strengthInput = document.createElement("input");
  strengthInput.id = "photo-strength";
  strengthInput.type = "range";
  strengthInput.min = "0";
  strengthInput.max = "100";
  strengthInput.step = "1";
  strengthInput.value = String(DEFAULT_PHOTO_STRENGTH);
  strengthInput.setAttribute("aria-label", "Style strength");

  const strengthValue = document.createElement("output");
  strengthValue.htmlFor = strengthInput.id;
  strengthValue.textContent = `${DEFAULT_PHOTO_STRENGTH}%`;

  const compareButton = document.createElement("button");
  compareButton.type = "button";
  compareButton.className = "compare-original";
  compareButton.textContent = "Hold to see original";
  compareButton.setAttribute("aria-pressed", "false");

  strengthLabel.append(strengthInput, strengthValue);
  controls.append(strengthLabel, compareButton);
  editor.replaceChildren(canvas, controls);

  try {
    const decoded = await decodePhoto(session.blob);
    if (activeSessionId !== session.id) {
      return;
    }
    const renderer = new WebGlPhotoRenderer(canvas);
    activePhotoRenderer = renderer;
    const maximumTextureSize = renderer.getMaximumTextureSize();
    const previewSize = fitWithin(
      decoded.width,
      decoded.height,
      Math.min(1200, maximumTextureSize),
    );
    canvas.width = previewSize.width;
    canvas.height = previewSize.height;
    let previewSource: TexImageSource = decoded.image;
    let previewSourceWidth = decoded.width;
    let previewSourceHeight = decoded.height;
    if (decoded.width > maximumTextureSize || decoded.height > maximumTextureSize) {
      const sourceCanvas = document.createElement("canvas");
      sourceCanvas.width = previewSize.width;
      sourceCanvas.height = previewSize.height;
      const context = sourceCanvas.getContext("2d");
      if (!context) {
        throw new GpuRendererError("The browser could not prepare the photo preview.");
      }
      context.drawImage(decoded.image, 0, 0, previewSize.width, previewSize.height);
      previewSource = sourceCanvas;
      previewSourceWidth = previewSize.width;
      previewSourceHeight = previewSize.height;
    }
    renderer.setSource(previewSource, previewSourceWidth, previewSourceHeight);

    let comparingOriginal = false;
    const renderPreview = (): void => {
      if (!renderer.render({
        style: activePhotoSettings.style,
        strength: activePhotoSettings.strength,
        comparingOriginal,
      })) {
        setStatus("The photo preview could not be rendered.", true);
      }
    };

    renderPreview();

    strengthInput.addEventListener("input", () => {
      activePhotoSettings.strength = strengthInput.valueAsNumber;
      strengthValue.textContent = `${activePhotoSettings.strength}%`;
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
      renderer.setSource(previewSource, previewSourceWidth, previewSourceHeight);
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
  activeObjectUrl = URL.createObjectURL(session.blob);
  editor.replaceChildren();
  activePhotoRenderer?.dispose();
  activePhotoRenderer = null;

  if (session.type.startsWith("image/")) {
    installPhotoExport(session, session.id);
    void setupPhotoEditor(session);
  } else {
    exportManager = new ExportManager();
    const media = document.createElement("video");
    media.setAttribute("src", activeObjectUrl);
    media.setAttribute("alt", session.name);
    media.controls = true;
    editor.append(media);
    void prepareExportForSession(session);
  }
  if (discardButton) {
    discardButton.hidden = false;
  }
  updateActionButtons();
  history.replaceState(null, "", `/session/${session.id}`);
}

async function restoreSession(): Promise<void> {
  const id = parseSessionId(location.pathname);
  if (!id) {
    try {
      await cleanupAbandonedSessions(null);
    } catch {
      // Cleanup is best-effort and must not block an otherwise valid app shell.
    }
    return;
  }
  try {
    const session = await getSession(id);
    if (!session) {
      setStatus("This media session was discarded or is no longer stored.", true);
      history.replaceState(null, "", "/");
      try {
        await cleanupAbandonedSessions(null);
      } catch {
        // Cleanup is best-effort.
      }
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
  discardButton.disabled = true;
  try {
    await discardSession(id);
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
    history.replaceState(null, "", "/");
  } catch (error) {
    setStatus(storageErrorMessage(error), true);
  } finally {
    discardButton.disabled = false;
    updateActionButtons();
  }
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
  releaseActiveObjectUrl();
  releaseTemporaryDownloadUrls();
});
void restoreSession();
updateActionButtons();

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  void navigator.serviceWorker.register("/sw.js", { scope: "/" });
}
