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
  /** Explicit rectangle in normalized full-frame transformed coordinates. */
  cropRect?: PixelRect;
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
    ...(geometry.cropRect && { cropRect: { ...geometry.cropRect } }),
  };
}

export function normalizeRotationTurns(turns: number): number {
  return ((Math.round(Number.isFinite(turns) ? turns : 0) % 4) + 4) % 4;
}

export function clampStraightening(degrees: number): number {
  return Math.min(45, Math.max(-45, Number.isFinite(degrees) ? degrees : 0));
}

export function clampCropState(
  crop: CropState,
  minimumScale = 0.1,
): CropState {
  return {
    x: clamp(crop.x, 0, 1, 0.5),
    y: clamp(crop.y, 0, 1, 0.5),
    scale: clamp(crop.scale, minimumScale, 1, 1),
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
  assertUsableSize(source);
  const rotated = getRotatedSourceSize(source, geometry.rotationTurns);
  const radians = (clampStraightening(geometry.straighteningDegrees) * Math.PI) / 180;
  const cosine = Math.abs(Math.cos(radians));
  const sine = Math.abs(Math.sin(radians));
  return {
    width: Math.max(
      1,
      Math.ceil(rotated.width * cosine + rotated.height * sine),
    ),
    height: Math.max(
      1,
      Math.ceil(rotated.width * sine + rotated.height * cosine),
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


export interface Point { x: number; y: number }

function assertUsableSize(size: Size): void {
  if (!Number.isFinite(size.width) || !Number.isFinite(size.height) ||
      size.width <= 0 || size.height <= 0) {
    throw new RangeError("Geometry requires positive finite dimensions.");
  }
}

function clamp(value: number, minimum: number, maximum: number, fallback = minimum): number {
  return Math.min(maximum, Math.max(minimum, Number.isNaN(value) ? fallback : value));
}

function center(rect: PixelRect): Point {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

function around(point: Point, width: number, height: number): PixelRect {
  return { x: point.x - width / 2, y: point.y - height / 2, width, height };
}

export function getGeometryAngle(geometry: PhotoGeometry): number {
  return normalizeRotationTurns(geometry.rotationTurns) * Math.PI / 2 + fineAngle(geometry);
}

function fineAngle(geometry: PhotoGeometry): number {
  return clampStraightening(geometry.straighteningDegrees) * Math.PI / 180;
}

function rotate(point: Point, radians: number): Point {
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  return { x: point.x * cosine - point.y * sine, y: point.x * sine + point.y * cosine };
}

export function sourceToTransformed(point: Point, source: Size, geometry: PhotoGeometry): Point {
  const frame = getStraightenedCanvasSize(source, geometry);
  const offset = rotate({ x: point.x - source.width / 2, y: point.y - source.height / 2 },
    getGeometryAngle(geometry));
  return { x: offset.x + frame.width / 2, y: offset.y + frame.height / 2 };
}

export function transformedToSource(point: Point, source: Size, geometry: PhotoGeometry): Point {
  const frame = getStraightenedCanvasSize(source, geometry);
  const offset = rotate({ x: point.x - frame.width / 2, y: point.y - frame.height / 2 },
    -getGeometryAngle(geometry));
  return { x: offset.x + source.width / 2, y: offset.y + source.height / 2 };
}

/** Map continuous pixel-edge coordinates between viewports, without rounding/clamping. */
export function mapPoint(point: Point, from: PixelRect, to: PixelRect): Point {
  return {
    x: to.x + (point.x - from.x) * to.width / from.width,
    y: to.y + (point.y - from.y) * to.height / from.height,
  };
}

/** Actual displayed image rectangle for object-fit: contain, including letterbox offsets. */
export function getContainedDisplayRect(
  preview: Size,
  box: PixelRect,
  position: Point = { x: 0.5, y: 0.5 },
): PixelRect {
  assertUsableSize(preview);
  assertUsableSize(box);
  const scale = Math.min(box.width / preview.width, box.height / preview.height);
  const width = preview.width * scale;
  const height = preview.height * scale;
  return {
    x: box.x + (box.width - width) * position.x,
    y: box.y + (box.height - height) * position.y,
    width,
    height,
  };
}

/** Fit dimensions and project the center onto the valid travel rectangle in rotated-source axes. */
export function constrainCropRect(source: Size, geometry: PhotoGeometry, desired: PixelRect): PixelRect {
  const frame = getStraightenedCanvasSize(source, geometry);
  const rotated = getRotatedSourceSize(source, geometry.rotationTurns);
  const radians = fineAngle(geometry);
  const cosine = Math.cos(radians);
  const sine = Math.abs(Math.sin(radians));
  const ratio = getAspectRatio(geometry.aspect, rotated);
  let width = clamp(desired.width, 1, frame.width);
  let height = clamp(desired.height, 1, frame.height);
  if (ratio !== null) {
    // Inscribe the new aspect in the requested area, preserving its center.
    width = Math.max(1, ratio, Math.min(width, height * ratio));
    height = width / ratio;
  }

  // Keeping all four corners inside is equivalent to bounding their projected extents.
  const scale = Math.min(1,
    rotated.width / (width * cosine + height * sine),
    rotated.height / (width * sine + height * cosine));
  width *= scale;
  height *= scale;
  const travelX = Math.max(0, (rotated.width - width * cosine - height * sine) / 2);
  const travelY = Math.max(0, (rotated.height - width * sine - height * cosine) / 2);
  const requested = center(desired);
  const offset = rotate({
    x: clamp(requested.x, 0, frame.width, frame.width / 2) - frame.width / 2,
    y: clamp(requested.y, 0, frame.height, frame.height / 2) - frame.height / 2,
  }, -radians);
  const position = rotate({
    x: clamp(offset.x, -travelX, travelX),
    y: clamp(offset.y, -travelY, travelY),
  }, radians);
  return around({ x: frame.width / 2 + position.x, y: frame.height / 2 + position.y }, width, height);
}

export function getInscribedContentBounds(source: Size, geometry: PhotoGeometry): PixelRect {
  const frame = getStraightenedCanvasSize(source, geometry);
  return constrainCropRect(source, geometry, { x: 0, y: 0, ...frame });
}

export function resolveCropRect(source: Size, geometry: PhotoGeometry): PixelRect {
  const frame = getStraightenedCanvasSize(source, geometry);
  if (geometry.cropRect) {
    const rect = geometry.cropRect;
    return constrainCropRect(source, geometry, {
      x: rect.x * frame.width, y: rect.y * frame.height,
      width: rect.width * frame.width, height: rect.height * frame.height,
    });
  }

  const crop = clampCropState(geometry.crop);
  const bounds = getInscribedContentBounds(source, geometry);
  const width = bounds.width * crop.scale;
  const height = bounds.height * crop.scale;
  return constrainCropRect(source, geometry, {
    x: (frame.width - width) * crop.x,
    y: (frame.height - height) * crop.y,
    width,
    height,
  });
}

export function moveCropRect(source: Size, geometry: PhotoGeometry, rect: PixelRect, delta: Point): PixelRect {
  return constrainCropRect(source, geometry, { ...rect, x: rect.x + delta.x, y: rect.y + delta.y });
}

/** Resize from a fixed corner toward the pointer. The crop can shift if it hits the source edge. */
export function resizeCropRect(source: Size, geometry: PhotoGeometry, anchor: Point, pointer: Point): PixelRect {
  const rotated = getRotatedSourceSize(source, geometry.rotationTurns);
  const ratio = getAspectRatio(geometry.aspect, rotated);
  let width = Math.max(1, Math.abs(pointer.x - anchor.x));
  let height = Math.max(1, Math.abs(pointer.y - anchor.y));
  if (ratio !== null) {
    width = Math.max(1, ratio, Math.min(width, height * ratio));
    height = width / ratio;
  }
  return constrainCropRect(source, geometry, {
    x: pointer.x < anchor.x ? anchor.x - width : anchor.x,
    y: pointer.y < anchor.y ? anchor.y - height : anchor.y,
    width,
    height,
  });
}

export function setCropRect(source: Size, geometry: PhotoGeometry, desired: PixelRect): PhotoGeometry {
  const frame = getStraightenedCanvasSize(source, geometry);
  const rect = constrainCropRect(source, geometry, desired);
  return {
    ...clonePhotoGeometry(geometry),
    cropRect: {
      x: rect.x / frame.width, y: rect.y / frame.height,
      width: rect.width / frame.width, height: rect.height / frame.height,
    },
  };
}

export function rotatePhotoGeometry(geometry: PhotoGeometry, clockwise: boolean): PhotoGeometry {
  const next = clonePhotoGeometry(geometry);
  next.rotationTurns = normalizeRotationTurns(geometry.rotationTurns + (clockwise ? 1 : -1));
  next.crop.x = clockwise ? 1 - geometry.crop.y : geometry.crop.y;
  next.crop.y = clockwise ? geometry.crop.x : 1 - geometry.crop.x;
  const rect = geometry.cropRect;
  if (rect) {
    next.cropRect = {
      x: clockwise ? 1 - rect.y - rect.height : rect.y,
      y: clockwise ? rect.x : 1 - rect.x - rect.width,
      width: rect.height,
      height: rect.width,
    };
  }
  return next;
}

export function setCropAspect(geometry: PhotoGeometry, aspect: CropAspect, source?: Size): PhotoGeometry {
  const next = { ...clonePhotoGeometry(geometry), aspect };
  // With source dimensions, freeze the currently visible composition before changing ratio.
  // Legacy controls can continue to use normalized pan/zoom without a rectangle.
  return source ? setCropRect(source, next, resolveCropRect(source, geometry)) : next;
}

export interface GeometryViewport {
  /** Viewport in transformed source pixels. */
  region: PixelRect;
  /** Corresponding backing pixels, with origin at (0, 0). */
  pixels: PixelRect;
}

export function getGeometryViewport(
  source: Size,
  geometry: PhotoGeometry,
  maximumDimension = Infinity,
  mode: "crop" | "full" = "crop",
): GeometryViewport {
  const region = mode === "crop"
    ? resolveCropRect(source, geometry)
    : { x: 0, y: 0, ...getStraightenedCanvasSize(source, geometry) };
  const rotated = getRotatedSourceSize(source, geometry.rotationTurns);
  const scale = Math.min(
    1,
    maximumDimension / Math.max(region.width, region.height),
    mode === "crop" ? rotated.width / region.width : 1,
    mode === "crop" ? rotated.height / region.height : 1,
  );
  return {
    region,
    pixels: {
      x: 0, y: 0,
      width: Math.max(1, Math.round(region.width * scale)),
      height: Math.max(1, Math.round(region.height * scale)),
    },
  };
}

export function getNaturalCropSize(source: Size, geometry: PhotoGeometry): Size {
  const { width, height } = getGeometryViewport(source, geometry).pixels;
  return { width, height };
}
