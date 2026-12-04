import { fitWithin, GpuRendererError, WebGlPhotoRenderer } from "./photo-renderer";
import type { PhotoStyleSettings } from "./style-config";
import {
  createPhotoGeometry,
  drawPhotoGeometryToCanvas,
  getNaturalCropSize,
  getRotatedSourceSize,
  getStraightenedCanvasSize,
  type PhotoGeometry,
} from "./photo-geometry";

export async function decodePhoto(
  blob: Blob,
): Promise<{ image: HTMLImageElement; width: number; height: number }> {
  const objectUrl = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.decoding = "async";
    image.src = objectUrl;
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new GpuRendererError("The photo could not be decoded."));
    });
    if (image.naturalWidth === 0 || image.naturalHeight === 0) {
      throw new GpuRendererError("The photo has no usable dimensions.");
    }
    return {
      image,
      width: image.naturalWidth,
      height: image.naturalHeight,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function renderPhotoToBlob(
  blob: Blob,
  settings: PhotoStyleSettings,
  geometry: PhotoGeometry = createPhotoGeometry(),
): Promise<Blob> {
  const decoded = await decodePhoto(blob);
  const sourceSize = { width: decoded.width, height: decoded.height };
  const rotated = getRotatedSourceSize(sourceSize, geometry.rotationTurns);
  const straightened = getStraightenedCanvasSize(sourceSize, geometry);
  const naturalSize = getNaturalCropSize(sourceSize, geometry);
  const sourceCanvas = document.createElement("canvas");
  drawPhotoGeometryToCanvas(
    decoded.image,
    sourceSize,
    geometry,
    sourceCanvas,
    Math.max(
      rotated.width,
      rotated.height,
      straightened.width,
      straightened.height,
    ),
  );
  if (
    sourceCanvas.width !== naturalSize.width ||
    sourceCanvas.height !== naturalSize.height
  ) {
    throw new GpuRendererError(
      "The browser could not prepare the selected photo region.",
    );
  }
  const canvas = document.createElement("canvas");
  canvas.width = sourceCanvas.width;
  canvas.height = sourceCanvas.height;

  const renderer = new WebGlPhotoRenderer(canvas);
  try {
    const maximumTextureSize = renderer.getMaximumTextureSize();
    const fitted = fitWithin(
      sourceCanvas.width,
      sourceCanvas.height,
      maximumTextureSize,
    );
    if (fitted.width !== sourceCanvas.width || fitted.height !== sourceCanvas.height) {
      throw new GpuRendererError(
        `This GPU supports textures up to ${maximumTextureSize}px. The photo is too large for full-resolution export.`,
      );
    }
    renderer.setSource(sourceCanvas, sourceCanvas.width, sourceCanvas.height);
    if (!renderer.render({ style: settings.style, strength: settings.strength })) {
      throw new GpuRendererError("The styled export could not be rendered.");
    }
  } finally {
    renderer.dispose();
  }

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blobResult) => {
        if (blobResult) {
          resolve(blobResult);
        } else {
          reject(new GpuRendererError("The browser could not encode the styled photo."));
        }
      },
      "image/jpeg",
      0.92,
    );
  });
}
