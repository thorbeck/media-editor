import "./styles.css";
import {
  cleanupAbandonedSessions,
  discardSession,
  getSession,
} from "./media-session-store";
import { importMediaFile, parseSessionId, storageErrorMessage } from "./media-import";

const input = document.querySelector<HTMLInputElement>("#media-input");
const status = document.querySelector<HTMLElement>("#import-status");
const editor = document.querySelector<HTMLElement>("#editor-region");
const discardButton = document.querySelector<HTMLButtonElement>("#discard-media");

let activeSessionId: string | null = null;
let activeObjectUrl: string | null = null;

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

function showSession(session: {
  id: string;
  blob: Blob;
  name: string;
  type: string;
}): void {
  if (!editor) {
    return;
  }
  activeSessionId = session.id;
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
  setStatus(`${session.name} is ready.`);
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
    activeSessionId = null;
    if (editor) {
      editor.replaceChildren();
    }
    discardButton.hidden = true;
    setStatus("Media session discarded.");
    history.replaceState(null, "", "/");
  } catch (error) {
    setStatus(storageErrorMessage(error), true);
  } finally {
    discardButton.disabled = false;
  }
});

window.addEventListener("beforeunload", releaseActiveObjectUrl);
void restoreSession();

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  void navigator.serviceWorker.register("/sw.js", { scope: "/" });
}
