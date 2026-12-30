export interface VideoPlaybackSupport {
  canPlayType: (type: string) => CanPlayTypeResult;
}

export function isHtmlVideoPlaybackSupported(
  video: VideoPlaybackSupport | null,
): boolean {
  return video !== null && typeof video.canPlayType === "function";
}

export function canPlayLocalVideoType(
  video: VideoPlaybackSupport,
  mimeType: string,
): boolean {
  if (!mimeType) {
    return true;
  }
  return video.canPlayType(mimeType) !== "";
}

export function detectVideoDynamicRangeWarning(
  name: string,
  mimeType: string,
): string | null {
  const indication = `${name} ${mimeType}`.toLowerCase();
  const knownHdr =
    indication.includes("hdr") ||
    indication.includes("dolby") ||
    indication.includes("pq") ||
    indication.includes("hlg") ||
    indication.includes("hvc1.2") ||
    indication.includes("hev1.2");
  if (knownHdr) {
    return "Known HDR or wide-dynamic-range metadata was detected. This preview uses SDR rendering and may lose highlight or color detail.";
  }
  return "Video preview uses SDR sRGB rendering. HDR metadata is not preserved.";
}

export class VideoSessionAdapter {
  readonly video: HTMLVideoElement;
  readonly objectUrl: string;
  private frameCallbackId: number | null = null;
  private animationFrameId: number | null = null;
  private readonly lifetime = new AbortController();

  get signal(): AbortSignal {
    return this.lifetime.signal;
  }
  private onFrame: ((video: HTMLVideoElement) => void) | null = null;

  constructor(blob: Blob, name: string) {
    if (!("HTMLVideoElement" in globalThis)) {
      throw new Error("HTML video playback is unavailable in this browser.");
    }
    this.video = document.createElement("video");
    if (!isHtmlVideoPlaybackSupported(this.video)) {
      throw new Error("This browser does not support HTML video playback.");
    }
    if (!canPlayLocalVideoType(this.video, blob.type)) {
      throw new Error(`This browser may not decode ${name}. Try an H.264/AAC MP4.`);
    }
    this.objectUrl = URL.createObjectURL(blob);
    this.video.src = this.objectUrl;
    this.video.preload = "auto";
    this.video.playsInline = true;
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        this.stopFrameRendering();
      } else if (!this.video.paused) {
        this.scheduleFrame();
      }
    }, { signal: this.signal });
  }

  async waitForReady(): Promise<void> {
    this.signal.throwIfAborted();
    if (this.video.error) throw new Error(this.decodeErrorMessage());
    if (this.video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      await new Promise<void>((resolve, reject) => {
        const listeners = new AbortController();
        const onAbort = (): void => {
          listeners.abort();
          reject(this.signal.reason);
        };
        const local = { signal: listeners.signal };
        const cleanup = (): void => {
          listeners.abort();
          this.signal.removeEventListener("abort", onAbort);
        };
        this.signal.addEventListener("abort", onAbort, { once: true });
        this.video.addEventListener("loadeddata", () => {
          cleanup();
          resolve();
        }, local);
        this.video.addEventListener("error", () => {
          cleanup();
          reject(new Error(this.decodeErrorMessage()));
        }, local);
      });
    }
    this.signal.throwIfAborted();
    if (!this.video.videoWidth || !this.video.videoHeight) {
      throw new Error("The selected video has no usable dimensions.");
    }
  }

  private decodeErrorMessage(): string {
    const error = this.video.error;
    if (error?.code === MediaError.MEDIA_ERR_DECODE) {
      return "The selected video cannot be decoded by this browser.";
    }
    if (error?.code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED) {
      return "The selected video format is unsupported. Try an H.264/AAC MP4.";
    }
    return "The selected video could not be loaded.";
  }

  startFrameRendering(onFrame: (video: HTMLVideoElement) => void): void {
    this.onFrame = onFrame;
    this.scheduleFrame();
  }

  stopFrameRendering(): void {
    if (this.frameCallbackId !== null) {
      const video = this.video as HTMLVideoElement & {
        cancelVideoFrameCallback?: (id: number) => void;
      };
      video.cancelVideoFrameCallback?.(this.frameCallbackId);
      this.frameCallbackId = null;
    }
    if (this.animationFrameId !== null) {
      cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }
  }

  renderOneFrame(onFrame: (video: HTMLVideoElement) => void): void {
    if (!this.signal.aborted) {
      onFrame(this.video);
    }
  }

  private scheduleFrame(): void {
    if (this.signal.aborted || this.video.paused || document.hidden) {
      this.stopFrameRendering();
      return;
    }
    if (!this.onFrame || this.frameCallbackId !== null || this.animationFrameId !== null) return;
    const video = this.video as HTMLVideoElement & {
      requestVideoFrameCallback?: (callback: () => void) => number;
    };
    if (typeof video.requestVideoFrameCallback === "function") {
      this.frameCallbackId = video.requestVideoFrameCallback(() => {
        this.frameCallbackId = null;
        if (!this.signal.aborted && !this.video.paused && !document.hidden) {
          this.onFrame?.(this.video);
          this.scheduleFrame();
        }
      });
      return;
    }
    this.animationFrameId = requestAnimationFrame(() => {
      this.animationFrameId = null;
      if (!this.signal.aborted && !this.video.paused && !document.hidden) {
        this.onFrame?.(this.video);
        this.scheduleFrame();
      }
    });
  }

  dispose(): void {
    if (this.signal.aborted) {
      return;
    }
    this.lifetime.abort();
    this.stopFrameRendering();
    this.onFrame = null;
    this.video.pause();
    this.video.removeAttribute("src");
    this.video.load();
    URL.revokeObjectURL(this.objectUrl);
  }
}
