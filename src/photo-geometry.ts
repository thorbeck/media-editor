export type CropAspect =
  | "original"
  | "free"
  | "1:1"
  | "4:5"
  | "9:16"
  | "16:9";

export interface Size {
  width: number;
  height: number;
}

export interface PixelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CropState {
  x: number;
  y: number;
  scale: number;
}

export interface PhotoGeometry {
  rotationTurns: number;
  straighteningDegrees: number;
  aspect: CropAspect;
  crop: CropState;
}

export const CROP_ASPECT_LABELS: Readonly<Record<CropAspect, string>> = Object.freeze({
  original: "Original",
  free: "Free",
  "1:1": "1:1",
  "4:5": "4:5",
  "9:16": "9:16",
  "16:9": "16:9",
});

export function createPhotoGeometry(): PhotoGeometry {
  return {
    rotationTurns: 0,
    straighteningDegrees: 0,
    aspect: "original",
    crop: { x: 0.5, y: 0.5, scale: 1 },
  };
}

export function clonePhotoGeometry(geometry: PhotoGeometry): PhotoGeometry {
  return {
    rotationTurns: geometry.rotationTurns,
    straighteningDegrees: geometry.straighteningDegrees,
    aspect: geometry.aspect,
    crop: { ...geometry.crop },
  };
}

export function normalizeRotationTurns(turns: number): number {
  return ((Math.round(turns) % 4) + 4) % 4;
}

export function clampStraightening(degrees: number): number {
  return Math.min(45, Math.max(-45, degrees));
}

export function clampCropState(
  crop: CropState,
  minimumScale = 0.1,
): CropState {
  return {
    x: Math.min(1, Math.max(0, crop.x)),
    y: Math.min(1, Math.max(0, crop.y)),
    scale: Math.min(1, Math.max(minimumScale, crop.scale)),
  };
}

export function getRotatedSourceSize(
  source: Size,
  rotationTurns: number,
): Size {
  const turns = normalizeRotationTurns(rotationTurns);
  if (turns % 2 === 1) {
    return { width: source.height, height: source.width };
  }
  return { width: source.width, height: source.height };
}

export function getStraightenedCanvasSize(
  source: Size,
  geometry: PhotoGeometry,
): Size {
  const rotated = getRotatedSourceSize(source, geometry.rotationTurns);
  const radians = (clampStraightening(geometry.straighteningDegrees) * Math.PI) / 180;
  const cosine = Math.abs(Math.cos(radians));
  const sine = Math.abs(Math.sin(radians));
  return {
    width: Math.max(
      1,
      Math.round(rotated.width * cosine + rotated.height * sine),
    ),
    height: Math.max(
      1,
      Math.round(rotated.width * sine + rotated.height * cosine),
    ),
  };
}

export function getAspectRatio(aspect: CropAspect, rotated: Size): number | null {
  switch (aspect) {
    case "1:1":
      return 1;
    case "4:5":
      return 4 / 5;
    case "9:16":
      return 9 / 16;
    case "16:9":
      return 16 / 9;
    case "original":
      return rotated.width / rotated.height;
    case "free":
      return null;
  }
}

function pointInConvexPolygon(
  point: { x: number; y: number },
  polygon: ReadonlyArray<{ x: number; y: number }>,
): boolean {
  let previousSign = 0;
  for (let index = 0; index < polygon.length; index += 1) {
    const first = polygon[index];
    const second = polygon[(index + 1) % polygon.length];
    const cross =
      (second.x - first.x) * (point.y - first.y) -
      (second.y - first.y) * (point.x - first.x);
    const sign = Math.sign(cross);
    if (sign !== 0) {
      if (previousSign !== 0 && sign !== previousSign) {
        return false;
      }
      previousSign = sign;
    }
  }
  return true;
}

export function getInscribedContentBounds(
  source: Size,
  geometry: PhotoGeometry,
): PixelRect {
  const rotated = getRotatedSourceSize(source, geometry.rotationTurns);
  const canvas = getStraightenedCanvasSize(source, geometry);
  const radians =
    (clampStraightening(geometry.straighteningDegrees) * Math.PI) / 180;
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  const polygon = [
    { x: -rotated.width / 2, y: -rotated.height / 2 },
    { x: rotated.width / 2, y: -rotated.height / 2 },
    { x: rotated.width / 2, y: rotated.height / 2 },
    { x: -rotated.width / 2, y: rotated.height / 2 },
  ].map((point) => ({
    x:
      canvas.width / 2 +
      point.x * cosine -
      point.y * sine,
    y:
      canvas.height / 2 +
      point.x * sine +
      point.y * cosine,
  }));

  const targetAspect =
    getAspectRatio(geometry.aspect, rotated) ?? canvas.width / canvas.height;
  let maximumWidth = Math.min(canvas.width, canvas.height * targetAspect);
  let maximumHeight = maximumWidth / targetAspect;
  let low = 0;
  let high = 1;

  for (let iteration = 0; iteration < 32; iteration += 1) {
    const scale = (low + high) / 2;
    const width = maximumWidth * scale;
    const height = maximumHeight * scale;
    const corners = [
      { x: canvas.width / 2 - width / 2, y: canvas.height / 2 - height / 2 },
      { x: canvas.width / 2 + width / 2, y: canvas.height / 2 - height / 2 },
      { x: canvas.width / 2 + width / 2, y: canvas.height / 2 + height / 2 },
      { x: canvas.width / 2 - width / 2, y: canvas.height / 2 + height / 2 },
    ];
    if (corners.every((corner) => pointInConvexPolygon(corner, polygon))) {
      low = scale;
    } else {
      high = scale;
    }
  }

  const width = maximumWidth * low;
  const height = maximumHeight * low;
  return {
    x: (canvas.width - width) / 2,
    y: (canvas.height - height) / 2,
    width,
    height,
  };
}

export function resolveCropRect(
  source: Size,
  geometry: PhotoGeometry,
): PixelRect {
  const canvas = getStraightenedCanvasSize(source, geometry);
  const bounds = getInscribedContentBounds(source, geometry);
  const crop = clampCropState(geometry.crop);
  const width = bounds.width * crop.scale;
  const height = bounds.height * crop.scale;
  const availableWidth = Math.max(0, bounds.width - width);
  const availableHeight = Math.max(0, bounds.height - height);
  const centerX = bounds.x + width / 2 + availableWidth * (crop.x - 0.5);
  const centerY = bounds.y + height / 2 + availableHeight * (crop.y - 0.5);

  const x = Math.min(
    canvas.width - width,
    Math.max(0, centerX - width / 2),
  );
  const y = Math.min(
    canvas.height - height,
    Math.max(0, centerY - height / 2),
  );

  return { x, y, width, height };
}

export function rotatePhotoGeometry(
  geometry: PhotoGeometry,
  clockwise: boolean,
): PhotoGeometry {
  return {
    ...clonePhotoGeometry(geometry),
    rotationTurns: normalizeRotationTurns(
      geometry.rotationTurns + (clockwise ? 1 : -1),
    ),
  };
}

export function setCropAspect(
  geometry: PhotoGeometry,
  aspect: CropAspect,
): PhotoGeometry {
  return {
    ...clonePhotoGeometry(geometry),
    aspect,
    crop: { x: 0.5, y: 0.5, scale: 1 },
  };
}

export function getNaturalCropSize(
  source: Size,
  geometry: PhotoGeometry,
): Size {
  const crop = resolveCropRect(source, geometry);
  const rotated = getRotatedSourceSize(source, geometry.rotationTurns);
  const scale = Math.min(
    1,
    rotated.width / crop.width,
    rotated.height / crop.height,
  );
  return {
    width: Math.max(1, Math.round(crop.width * scale)),
    height: Math.max(1, Math.round(crop.height * scale)),
  };
}

export function drawPhotoGeometryToCanvas(
  source: CanvasImageSource,
  sourceSize: Size,
  geometry: PhotoGeometry,
  canvas: HTMLCanvasElement,
  maximumDimension: number,
): Size {
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("The browser could not prepare the photo canvas.");
  }

  const rotated = getRotatedSourceSize(sourceSize, geometry.rotationTurns);
  const straight = getStraightenedCanvasSize(sourceSize, geometry);
  const tempScale = Math.min(
    1,
    maximumDimension / Math.max(straight.width, straight.height),
  );
  const tempWidth = Math.max(1, Math.round(straight.width * tempScale));
  const tempHeight = Math.max(1, Math.round(straight.height * tempScale));
  const temp = document.createElement("canvas");
  temp.width = tempWidth;
  temp.height = tempHeight;
  const tempContext = temp.getContext("2d");
  if (!tempContext) {
    throw new Error("The browser could not prepare the rotated photo.");
  }

  const radians =
    (clampStraightening(geometry.straighteningDegrees) * Math.PI) / 180;
  tempContext.translate(tempWidth / 2, tempHeight / 2);
  tempContext.scale(tempWidth / straight.width, tempHeight / straight.height);
  tempContext.rotate(radians);
  tempContext.rotate((normalizeRotationTurns(geometry.rotationTurns) * Math.PI) / 2);
  tempContext.drawImage(
    source,
    -sourceSize.width / 2,
    -sourceSize.height / 2,
    sourceSize.width,
    sourceSize.height,
  );

  const crop = resolveCropRect(sourceSize, geometry);
  const cropLeft = crop.x * (tempWidth / straight.width);
  const cropTop = crop.y * (tempHeight / straight.height);
  const cropWidth = crop.width * (tempWidth / straight.width);
  const cropHeight = crop.height * (tempHeight / straight.height);
  const availableScale = Math.min(
    1,
    rotated.width / cropWidth,
    rotated.height / cropHeight,
  );
  const outputWidth = Math.max(1, Math.round(cropWidth * availableScale));
  const outputHeight = Math.max(1, Math.round(cropHeight * availableScale));
  canvas.width = outputWidth;
  canvas.height = outputHeight;
  context.clearRect(0, 0, outputWidth, outputHeight);
  context.drawImage(
    temp,
    cropLeft,
    cropTop,
    cropWidth,
    cropHeight,
    0,
    0,
    outputWidth,
    outputHeight,
  );
  return { width: outputWidth, height: outputHeight };
}
