import "./styles.css";
import {
  cleanupAbandonedSessions,
  discardSession,
  getSession,
} from "./media-session-store";
import { importMediaFile, parseSessionId, storageErrorMessage } from "./media-import";
import { ExportManager, type ExportSource } from "./export-manager";

const input = document.querySelector<HTMLInputElement>("#media-input");
const status = document.querySelector<HTMLElement>("#import-status");
const editor = document.querySelector<HTMLElement>("#editor-region");
const discardButton = document.querySelector<HTMLButtonElement>("#discard-media");
const shareButton = document.querySelector<HTMLButtonElement>("#share-media");
const saveButton = document.querySelector<HTMLButtonElement>("#save-media");

let activeSessionId: string | null = null;
let activeObjectUrl: string | null = null;
const temporaryDownloadUrls = new Set<string>();
const exportManager = new ExportManager();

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

  const media =
    session.type.startsWith("video/")
      ? document.createElement("video")
      : document.createElement("img");
  media.setAttribute("src", activeObjectUrl);
  media.setAttribute("alt", session.name);
  if (media instanceof HTMLVideoElement) {
    media.controls = true;
  }
  editor.append(media);
  if (discardButton) {
    discardButton.hidden = false;
  }
  updateActionButtons();
  history.replaceState(null, "", `/session/${session.id}`);
  void prepareExportForSession(session);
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
