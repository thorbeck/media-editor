import type { MediaSession } from "./media-session-store";
import { replaceSession } from "./media-session-store";

export interface MediaMetadata {
  width?: number;
  height?: number;
  duration?: number;
}

export function parseSessionId(pathname: string): string | null {
  const match = /^\/session\/([A-Za-z0-9-]+)\/?$/.exec(pathname);
  return match?.[1] ?? null;
}

export function validateMediaFile(file: File): void {
  if (file.size === 0) {
    throw new Error("The selected file is empty.");
  }
  if (!file.type.startsWith("image/") && !file.type.startsWith("video/")) {
    throw new Error("Only photo or video files are supported.");
  }
}

export async function readMediaMetadata(file: File): Promise<MediaMetadata> {
  const objectUrl = URL.createObjectURL(file);
  try {
    if (file.type.startsWith("image/")) {
      const image = new Image();
      image.src = objectUrl;
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error("The selected photo cannot be decoded."));
      });
      if (image.naturalWidth === 0 || image.naturalHeight === 0) {
        throw new Error("The selected photo has no usable dimensions.");
      }
      return { width: image.naturalWidth, height: image.naturalHeight };
    }

    const video = document.createElement("video");
    video.preload = "metadata";
    video.src = objectUrl;
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error("The selected video cannot be decoded."));
    });
    if (video.videoWidth === 0 || video.videoHeight === 0) {
      throw new Error("The selected video has no usable dimensions.");
    }
    return {
      width: video.videoWidth,
      height: video.videoHeight,
      duration: Number.isFinite(video.duration) ? video.duration : undefined,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function importMediaFile(file: File): Promise<MediaSession> {
  validateMediaFile(file);
  const metadata = await readMediaMetadata(file);
  const session: MediaSession = {
    id: crypto.randomUUID(),
    blob: file,
    name: file.name,
    type: file.type,
    size: file.size,
    lastModified: file.lastModified,
    createdAt: Date.now(),
    ...metadata,
  };
  await replaceSession(session);
  return session;
}

export function storageErrorMessage(error: unknown): string {
  if (
    error instanceof DOMException &&
    (error.name === "QuotaExceededError" || error.name === "NS_ERROR_DOM_QUOTA_REACHED")
  ) {
    return "Device storage is full. Free some storage, then try again.";
  }
  if (error instanceof DOMException && error.name === "InvalidStateError") {
    return "Browser storage is unavailable. Enable site storage and try again.";
  }
  return error instanceof Error ? error.message : "The media could not be imported.";
}
