import {
  getAspectRatio,
  getRotatedSourceSize,
  moveCropRect,
  resolveCropRect,
  rotatePhotoGeometry,
  setCropRect,
  sourceToTransformed,
  transformedToSource,
  type PhotoGeometry,
  type PixelRect,
  type Point,
  type Size,
} from "../photo/crop-geometry";

export interface CropHandle {
  x: -1 | 0 | 1;
  y: -1 | 0 | 1;
}

export function hitCrop(rect: PixelRect, point: Point, radius: number): CropHandle | null {
  const x = point.x - rect.x;
  const y = point.y - rect.y;
  if (x < -radius || y < -radius || x > rect.width + radius || y > rect.height + radius) {
    return null;
  }
  // On small crops, keep the middle reachable for moving the frame.
  const axis = (offset: number, length: number): -1 | 0 | 1 => {
    const reach = Math.min(radius, length / 3);
    if (offset <= reach) return -1;
    if (offset >= length - reach) return 1;
    return 0;
  };
  return { x: axis(x, rect.width), y: axis(y, rect.height) };
}

export function dragCrop(
  source: Size,
  geometry: PhotoGeometry,
  rect: PixelRect,
  handle: CropHandle,
  delta: Point,
  minimum = 1,
): PixelRect {
  if (!handle.x && !handle.y) return moveCropRect(source, geometry, rect, delta);

  const ratio = getAspectRatio(geometry.aspect, getRotatedSourceSize(source, geometry.rotationTurns));
  const dw = handle.x * delta.x;
  const dh = handle.y * delta.y;
  let width = Math.max(Math.min(rect.width, minimum), rect.width + dw);
  let height = Math.max(Math.min(rect.height, minimum), rect.height + dh);
  if (ratio !== null) {
    const change = handle.x && handle.y
      ? (dw + dh / ratio) / (1 + 1 / ratio ** 2)
      : handle.x ? dw : dh * ratio;
    width = Math.max(Math.min(rect.width, minimum * Math.max(1, ratio)), rect.width + change);
    height = width / ratio;
  }
  // The opposite corner stays fixed; an edge drag keeps the other axis centered.
  const candidate = (fraction: number): PixelRect => {
    const w = rect.width + (width - rect.width) * fraction;
    const h = rect.height + (height - rect.height) * fraction;
    return {
      x: rect.x - (w - rect.width) * (1 - handle.x) / 2,
      y: rect.y - (h - rect.height) * (1 - handle.y) / 2,
      width: w,
      height: h,
    };
  };
  const end = candidate(1);
  let fraction = 1;
  for (const right of [false, true]) {
    for (const bottom of [false, true]) {
      const corner = (box: PixelRect): Point => transformedToSource({
        x: box.x + (right ? box.width : 0),
        y: box.y + (bottom ? box.height : 0),
      }, source, geometry);
      const start = corner(rect);
      const target = corner(end);
      // Clip each corner's straight-line travel to the source rectangle.
      for (const [from, to, limit] of [
        [start.x, target.x, source.width], [start.y, target.y, source.height],
      ]) {
        if (to < -1e-7) fraction = Math.min(fraction, Math.max(0, from) / (from - to));
        else if (to > limit + 1e-7) {
          fraction = Math.min(fraction, Math.max(0, limit - from) / (to - from));
        }
      }
    }
  }
  return candidate(fraction);
}

/** Rotate about the source center without repeatedly shrinking fixed-ratio crops. */
export function turnCrop(source: Size, geometry: PhotoGeometry): PhotoGeometry {
  const next = rotatePhotoGeometry(geometry, true);
  if (!geometry.cropRect || geometry.aspect === "free" || geometry.aspect === "original") return next;
  const rect = resolveCropRect(source, geometry);
  return placeAtSourceCenter(source, geometry, next, rect);
}

export function straightenCrop(source: Size, geometry: PhotoGeometry, degrees: number): PhotoGeometry {
  if (geometry.straighteningDegrees === degrees) return geometry;
  const next = { ...geometry, straighteningDegrees: degrees };
  if (!geometry.cropRect) return next;
  return placeAtSourceCenter(source, geometry, next, resolveCropRect(source, geometry));
}

function placeAtSourceCenter(
  source: Size, previous: PhotoGeometry, next: PhotoGeometry, rect: PixelRect,
): PhotoGeometry {
  const center = transformedToSource({
    x: rect.x + rect.width / 2, y: rect.y + rect.height / 2,
  }, source, previous);
  const target = sourceToTransformed(center, source, next);
  return setCropRect(source, next, {
    ...rect, x: target.x - rect.width / 2, y: target.y - rect.height / 2,
  });
}
