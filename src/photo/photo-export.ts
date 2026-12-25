import { fitWithin, GpuRendererError, WebGlPhotoRenderer } from "./photo-renderer";
import type { PhotoStyleSettings } from "./style-config";
import { getExportLayout, type PhotoExportProfile } from "./export-profile";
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
  profile?: PhotoExportProfile,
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
  let renderSource = sourceCanvas;
  if (profile) {
    const layout = getExportLayout(sourceCanvas, profile);
    renderSource = document.createElement("canvas");
    renderSource.width = layout.size.width;
    renderSource.height = layout.size.height;
    const context = renderSource.getContext("2d");
    if (!context) throw new GpuRendererError("The browser could not prepare the export crop.");
    context.drawImage(sourceCanvas, layout.crop.x, layout.crop.y, layout.crop.width, layout.crop.height,
      0, 0, layout.size.width, layout.size.height);
  }
  const canvas = document.createElement("canvas");
  canvas.width = renderSource.width;
  canvas.height = renderSource.height;

  const renderer = new WebGlPhotoRenderer(canvas);
  try {
    const maximumTextureSize = renderer.getMaximumTextureSize();
    const fitted = fitWithin(
      renderSource.width,
      renderSource.height,
      maximumTextureSize,
    );
    if (fitted.width !== renderSource.width || fitted.height !== renderSource.height) {
      throw new GpuRendererError(
        `This GPU supports textures up to ${maximumTextureSize}px. The photo is too large for full-resolution export.`,
      );
    }
    renderer.setSource(renderSource, renderSource.width, renderSource.height);
    if (!renderer.render({ ...settings, sharpening: profile?.sharpening })) {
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
      profile?.quality ?? 0.92,
    );
  });
}
