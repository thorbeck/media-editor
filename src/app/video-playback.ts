import type { VideoSessionAdapter } from "../video/video-session-adapter";

function formatTime(seconds: number): string {
  const elapsed = Math.max(0, Math.floor(seconds));
  return `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, "0")}`;
}

export function bindVideoPlayback(
  adapter: VideoSessionAdapter,
  renderPreview: () => void,
  setStatus: (message: string, isError?: boolean) => void,
): { element: HTMLElement; setCropping: (active: boolean) => void } {
  const { video, signal } = adapter;
  const element = document.createElement("div");
  element.className = "video-playback";
  element.setAttribute("role", "group");
  element.setAttribute("aria-label", "Video playback");

  const play = document.createElement("button");
  play.type = "button";
  play.className = "workspace-button";
  const seek = document.createElement("input");
  seek.type = "range";
  seek.min = "0";
  seek.step = "any";
  seek.setAttribute("aria-label", "Seek video");
  const time = document.createElement("span");
  time.className = "video-time";
  element.append(play, seek, time);

  const sync = (): void => {
    play.textContent = video.paused || video.ended ? "Play" : "Pause";
    const canSeek = Number.isFinite(video.duration) && video.duration > 0;
    seek.disabled = !canSeek;
    seek.max = canSeek ? String(video.duration) : "0";
    seek.value = String(video.currentTime);
    const position = formatTime(video.currentTime);
    const duration = canSeek ? formatTime(video.duration) : "—";
    time.textContent = `${position} / ${duration}`;
    seek.setAttribute("aria-valuetext", `${position} of ${duration}`);
  };

  play.addEventListener("click", async () => {
    if (!video.paused && !video.ended) {
      video.pause();
      sync();
      return;
    }
    try {
      // Keep play() in the user gesture so audible playback is allowed.
      await video.play();
    } catch (error) {
      if (!signal.aborted && !(error instanceof DOMException && error.name === "AbortError")) {
        setStatus("Video playback could not start.", true);
      }
    }
  }, { signal });
  seek.addEventListener("input", () => {
    video.currentTime = seek.valueAsNumber;
    sync();
  }, { signal });

  for (const event of ["play", "pause", "ended", "timeupdate", "durationchange"]) {
    video.addEventListener(event, sync, { signal });
  }
  video.addEventListener("playing", () => adapter.startFrameRendering(renderPreview), { signal });
  for (const event of ["pause", "ended", "waiting", "error"]) {
    video.addEventListener(event, () => adapter.stopFrameRendering(), { signal });
  }
  video.addEventListener("seeked", renderPreview, { signal });
  video.addEventListener("pause", renderPreview, { signal });
  video.addEventListener("ended", renderPreview, { signal });
  video.addEventListener("error", () => {
    setStatus("The video could not be decoded during playback.", true);
  }, { signal });

  sync();
  return {
    element,
    setCropping(active) {
      play.disabled = active;
      if (active) {
        video.pause();
        adapter.stopFrameRendering();
      }
      sync();
    },
  };
}
