import {
  ALL_FORMATS,
  BlobSource,
  BufferTarget,
  Conversion,
  ConversionCanceledError,
  Input,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  canEncodeAudio,
  canEncodeVideo,
  type VideoSample,
} from "mediabunny";
import {
  drawPhotoGeometryToCanvas,
  getNaturalCropSize,
  type PhotoGeometry,
  type Size,
} from "../photo/photo-geometry";
import { GpuRendererError, WebGlPhotoRenderer } from "../photo/photo-renderer";
import type { PhotoStyleSettings } from "../photo/style-config";
import type { ExportSource } from "../core/export-manager";

export class VideoExportError extends Error {}
export class VideoExportCanceledError extends Error {}

export interface VideoExportOptions {
  style: PhotoStyleSettings;
  geometry: PhotoGeometry;
  onProgress?: (progress: number, processedSeconds: number) => void;
}

export function fitVideoExportSize(
  naturalSize: Size,
): Size {
  if (!Number.isFinite(naturalSize.width) || !Number.isFinite(naturalSize.height) ||
      naturalSize.width <= 0 || naturalSize.height <= 0) {
    throw new VideoExportError("The selected video has no usable dimensions.");
  }

  const portrait = naturalSize.height > naturalSize.width;
  const maximumWidth = portrait ? 1080 : 1920;
  const maximumHeight = portrait ? 1920 : 1080;
  const scale = Math.min(
    1,
    maximumWidth / naturalSize.width,
    maximumHeight / naturalSize.height,
  );
  const width = Math.floor(Math.round(naturalSize.width * scale) / 2) * 2;
  const height = Math.floor(Math.round(naturalSize.height * scale) / 2) * 2;
  if (width < 2 || height < 2) {
    throw new VideoExportError("The selected crop is too small to encode without upscaling. Try a larger crop.");
  }
  return { width, height };
}

async function isDecoderConfigSupported(
  kind: "video" | "audio",
  config: VideoDecoderConfig | AudioDecoderConfig | null,
): Promise<boolean> {
  if (!config) {
    return false;
  }
  try {
    if (kind === "video" && typeof VideoDecoder !== "undefined" && typeof VideoDecoder.isConfigSupported === "function") {
      return (await VideoDecoder.isConfigSupported(config as VideoDecoderConfig)).supported === true;
    }
    if (kind === "audio" && typeof AudioDecoder !== "undefined" && typeof AudioDecoder.isConfigSupported === "function") {
      return (await AudioDecoder.isConfigSupported(config as AudioDecoderConfig)).supported === true;
    }
  } catch {
    return false;
  }
  return true;
}

export async function exportVideoToMp4(
  source: ExportSource,
  options: VideoExportOptions,
  signal: AbortSignal,
): Promise<File> {
  if (signal.aborted) {
    throw new VideoExportCanceledError("Video export cancelled.");
  }

  const input = new Input({
    formats: ALL_FORMATS,
    source: new BlobSource(source.blob),
  });
  let conversion: Conversion | null = null;
  let renderer: WebGlPhotoRenderer | null = null;
  const geometryCanvas = document.createElement("canvas");
  let abortHandler: (() => void) | null = null;

  try {
    if (!(await input.canRead())) {
      throw new VideoExportError("This video container is unsupported. Try an H.264/AAC MP4.");
    }

    const videoTrack = await input.getPrimaryVideoTrack();
    if (!videoTrack) {
      throw new VideoExportError("The selected file has no usable video track.");
    }
    if (!(await videoTrack.canDecode())) {
      throw new VideoExportError("The source video codec cannot be decoded by this browser.");
    }
    const videoDecoderConfig = await videoTrack.getDecoderConfig();
    if (!(await isDecoderConfigSupported("video", videoDecoderConfig))) {
      throw new VideoExportError("The source video decoder configuration is unsupported.");
    }
    if (await videoTrack.hasHighDynamicRange()) {
      throw new VideoExportError("HDR video is not supported by this SDR export. Use an SDR H.264 MP4.");
    }

    const sourceWidth = await videoTrack.getDisplayWidth();
    const sourceHeight = await videoTrack.getDisplayHeight();
    const naturalSize = getNaturalCropSize(
      { width: sourceWidth, height: sourceHeight },
      options.geometry,
    );
    const outputSize = fitVideoExportSize(naturalSize);

    const frameRateMetrics = await videoTrack.computeFrameRateMetrics();
    const frameRate = frameRateMetrics.bestGuessFrameRate;
    if (!(await canEncodeVideo("avc", {
      width: outputSize.width,
      height: outputSize.height,
      frameRate,
      quality: QUALITY_HIGH,
    }))) {
      throw new VideoExportError(
        `This browser cannot encode H.264 at ${outputSize.width}x${outputSize.height}. Try a smaller crop or use a compatible browser.`,
      );
    }

    const audioTrack = await input.getPrimaryAudioTrack();
    if (audioTrack) {
      if (!(await audioTrack.canDecode())) {
        throw new VideoExportError("The source audio codec cannot be decoded. Audio must be preserved, so export stopped.");
      }
      const audioDecoderConfig = await audioTrack.getDecoderConfig();
      if (!(await isDecoderConfigSupported("audio", audioDecoderConfig))) {
        throw new VideoExportError("The source audio decoder configuration is unsupported. Export stopped to avoid losing audio.");
      }
      const channels = await audioTrack.getNumberOfChannels();
      const sampleRate = await audioTrack.getSampleRate();
      if (!(await canEncodeAudio("aac", {
        numberOfChannels: channels,
        sampleRate,
        quality: QUALITY_HIGH,
      }))) {
        throw new VideoExportError("This browser cannot preserve the source audio with compatible AAC encoding.");
      }
    }

    const target = new BufferTarget();
    const output = new Output({
      format: new Mp4OutputFormat(),
      target,
    });

    const outputCanvas = document.createElement("canvas");
    outputCanvas.width = outputSize.width;
    outputCanvas.height = outputSize.height;
    renderer = new WebGlPhotoRenderer(outputCanvas);
    const maximumTextureSize = renderer.getMaximumTextureSize();
    if (outputSize.width > maximumTextureSize || outputSize.height > maximumTextureSize) {
      throw new GpuRendererError(
        `This GPU supports textures up to ${maximumTextureSize}px. The video export exceeds this limit.`,
      );
    }

    const audioCodec = audioTrack ? await audioTrack.getCodec() : null;
    conversion = await Conversion.init({
      input,
      output,
      tracks: "primary",
      showWarnings: false,
      video: {
        discard: false,
        codec: "avc",
        quality: QUALITY_HIGH,
        alpha: "discard",
        forceTranscode: true,
        allowTransformationMetadata: false,
        processedWidth: outputSize.width,
        processedHeight: outputSize.height,
        process: (sample: VideoSample): HTMLCanvasElement => {
          if (signal.aborted) {
            throw new VideoExportCanceledError("Video export cancelled.");
          }
          const rawCanvas = document.createElement("canvas");
          rawCanvas.width = Math.max(1, sample.displayWidth);
          rawCanvas.height = Math.max(1, sample.displayHeight);
          const rawContext = rawCanvas.getContext("2d", { alpha: false });
          if (!rawContext) {
            sample.close();
            throw new VideoExportError("The browser could not prepare video frame rendering.");
          }
          try {
            sample.draw(
              rawContext,
              0,
              0,
              rawCanvas.width,
              rawCanvas.height,
            );
          } finally {
            sample.close();
          }

          drawPhotoGeometryToCanvas(
            rawCanvas,
            { width: rawCanvas.width, height: rawCanvas.height },
            options.geometry,
            geometryCanvas,
            Math.max(outputSize.width, outputSize.height),
          );
          outputCanvas.width = outputSize.width;
          outputCanvas.height = outputSize.height;
          renderer?.setSource(
            geometryCanvas,
            geometryCanvas.width,
            geometryCanvas.height,
          );
          if (!renderer?.render({
            ...options.style,
            comparingOriginal: false,
          })) {
            throw new GpuRendererError("The styled video frame could not be rendered.");
          }
          return outputCanvas;
        },
      },
      audio: audioTrack
        ? audioCodec === "aac"
          ? {}
          : {
              discard: false,
              codec: "aac",
              quality: QUALITY_HIGH,
              forceTranscode: true,
            }
        : { discard: true },
      copy: {
        mode: "preferred",
        shiftTolerance: 0,
      },
    });

    if (!conversion.isValid) {
      const discarded = conversion.discardedTracks
        .map((track) => track.reason)
        .join(", ");
      throw new VideoExportError(`The MP4 conversion is unsupported: ${discarded || "one or more tracks could not be preserved"}.`);
    }
    if (audioTrack && !conversion.utilizedTracks.includes(audioTrack)) {
      throw new VideoExportError("The source audio track could not be preserved in MP4. Export stopped.");
    }

    conversion.onProgress = (progress, processedSeconds) => {
      if (!signal.aborted) {
        options.onProgress?.(progress, processedSeconds);
      }
    };

    abortHandler = () => {
      void conversion?.cancel();
    };
    signal.addEventListener("abort", abortHandler, { once: true });

    await conversion.execute();
    if (signal.aborted) {
      throw new VideoExportCanceledError("Video export cancelled.");
    }
    if (!target.buffer) {
      throw new VideoExportError("The MP4 encoder produced no output.");
    }

    const name = source.name.replace(/\.[^.]+$/, "") + ".mp4";
    return new File([target.buffer], name, {
      type: "video/mp4",
      lastModified: source.lastModified,
    });
  } catch (error) {
    if (signal.aborted || error instanceof ConversionCanceledError) {
      throw new VideoExportCanceledError("Video export cancelled.");
    }
    if (error instanceof VideoExportError || error instanceof GpuRendererError) {
      throw error;
    }
    throw new VideoExportError(
      error instanceof Error
        ? `The video could not be encoded: ${error.message}`
        : "The video could not be encoded.",
    );
  } finally {
    if (abortHandler) {
      signal.removeEventListener("abort", abortHandler);
    }
    if (conversion && conversion.state !== "done" && conversion.state !== "canceled") {
      await conversion.cancel().catch(() => undefined);
    }
    renderer?.dispose();
    input.dispose();
  }
}
