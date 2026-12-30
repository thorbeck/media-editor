import {
  getGeometryAngle,
  getGeometryViewport,
  getStraightenedCanvasSize,
  type PhotoGeometry,
  type Size,
} from "./crop-geometry";

export * from "./crop-geometry";

/** Draw the committed crop by default; use "full" for an interactive crop surface. */
export function drawPhotoGeometryToCanvas(
  source: CanvasImageSource,
  sourceSize: Size,
  geometry: PhotoGeometry,
  canvas: HTMLCanvasElement,
  maximumDimension: number,
  mode: "crop" | "full" = "crop",
): Size {
  const { region, pixels } = getGeometryViewport(sourceSize, geometry, maximumDimension, mode);
  const frame = getStraightenedCanvasSize(sourceSize, geometry);
  const { width, height } = pixels;
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("The browser could not prepare the photo canvas.");
  }

  context.scale(width / region.width, height / region.height);
  context.translate(frame.width / 2 - region.x, frame.height / 2 - region.y);
  context.rotate(getGeometryAngle(geometry));
  context.drawImage(source, -sourceSize.width / 2, -sourceSize.height / 2,
    sourceSize.width, sourceSize.height);
  // The canvas is reused by existing callers.
  context.resetTransform();
  return { width, height };
}
