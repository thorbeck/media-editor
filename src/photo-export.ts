import { fitWithin, GpuRendererError, WebGlPhotoRenderer } from "./photo-renderer";
import type { PhotoStyleSettings } from "./style-config";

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
): Promise<Blob> {
  const decoded = await decodePhoto(blob);
  const canvas = document.createElement("canvas");
  canvas.width = decoded.width;
  canvas.height = decoded.height;

  const renderer = new WebGlPhotoRenderer(canvas);
  try {
    const maximumTextureSize = renderer.getMaximumTextureSize();
    const fitted = fitWithin(
      decoded.width,
      decoded.height,
      maximumTextureSize,
    );
    if (fitted.width !== decoded.width || fitted.height !== decoded.height) {
      throw new GpuRendererError(
        `This GPU supports textures up to ${maximumTextureSize}px. The photo is too large for full-resolution export.`,
      );
    }
    renderer.setSource(decoded.image, decoded.width, decoded.height);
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
