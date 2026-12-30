import { describe, expect, test } from "vitest";
import {
  constrainCropRect,
  createPhotoGeometry,
  getContainedDisplayRect,
  getGeometryViewport,
  getNaturalCropSize,
  mapPoint,
  moveCropRect,
  resizeCropRect,
  resolveCropRect,
  rotatePhotoGeometry,
  setCropAspect,
  setCropRect,
  sourceToTransformed,
  transformedToSource,
} from "../../../src/photo/crop-geometry";

const landscape = { width: 640, height: 480 };

describe("crop geometry", () => {
  test("retains natural dimensions and swaps Original with a quarter turn", () => {
    const geometry = createPhotoGeometry();
    expect(getNaturalCropSize(landscape, geometry)).toEqual(landscape);
    expect(getNaturalCropSize(landscape, rotatePhotoGeometry(geometry, true)))
      .toEqual({ width: 480, height: 640 });
    expect(resolveCropRect(landscape, setCropAspect(geometry, "1:1")))
      .toEqual({ x: 80, y: 0, width: 480, height: 480 });
  });

  test("preserves independent Free dimensions, full edge travel and minimum size", () => {
    const free = setCropAspect(createPhotoGeometry(), "free");
    const resized = resizeCropRect(landscape, free, { x: 40, y: 60 }, { x: 160, y: 115 });
    expect(resized).toEqual({ x: 40, y: 60, width: 120, height: 55 });
    const geometry = setCropRect(landscape, free, resized);
    const resolved = resolveCropRect(landscape, geometry);
    expect(resolved).toEqual(resized);
    expect(moveCropRect(landscape, geometry, resolved, { x: 1000, y: 1000 }))
      .toEqual({ x: 520, y: 425, width: 120, height: 55 });
    expect(moveCropRect(landscape, geometry, resolved, { x: -1000, y: -1000 }))
      .toEqual({ x: 0, y: 0, width: 120, height: 55 });
    expect(resizeCropRect(landscape, geometry, { x: 50, y: 50 }, { x: 50, y: 50 }))
      .toEqual({ x: 50, y: 50, width: 1, height: 1 });
  });

  test("legacy pan reaches both edges without changing centered framing", () => {
    const geometry = createPhotoGeometry();
    geometry.crop.scale = 0.5;
    expect(resolveCropRect(landscape, geometry)).toEqual({ x: 160, y: 120, width: 320, height: 240 });
    geometry.crop.x = 0;
    geometry.crop.y = 1;
    expect(resolveCropRect(landscape, geometry)).toEqual({ x: 0, y: 240, width: 320, height: 240 });
  });

  test("locks aspect around existing composition and rotates a Free crop with its subject", () => {
    const free = setCropAspect(createPhotoGeometry(), "free");
    const geometry = setCropRect(landscape, free, { x: 40, y: 70, width: 200, height: 100 });
    expect(resolveCropRect(landscape, setCropAspect(geometry, "1:1", landscape)))
      .toEqual({ x: 90, y: 70, width: 100, height: 100 });
    const rotated = resolveCropRect(landscape, rotatePhotoGeometry(geometry, true));
    expect(rotated.x).toBeCloseTo(310);
    expect(rotated.y).toBeCloseTo(40);
    expect(rotated.width).toBeCloseTo(100);
    expect(rotated.height).toBeCloseTo(200);
  });

  test.each([[-23, 0], [23, 1], [-45, 2], [45, 3]])(
    "contains every crop corner and round-trips coordinates at %s degrees and %s turns",
    (straighteningDegrees, rotationTurns) => {
      const source = { width: 301, height: 599 };
      const geometry = { ...createPhotoGeometry(), rotationTurns, straighteningDegrees };
      const moved = constrainCropRect(source, geometry, { x: -30, y: 500, width: 142, height: 310 });
      for (const x of [moved.x, moved.x + moved.width]) {
        for (const y of [moved.y, moved.y + moved.height]) {
          const point = transformedToSource({ x, y }, source, geometry);
          expect(point.x).toBeGreaterThanOrEqual(-1e-9);
          expect(point.y).toBeGreaterThanOrEqual(-1e-9);
          expect(point.x).toBeLessThanOrEqual(source.width + 1e-9);
          expect(point.y).toBeLessThanOrEqual(source.height + 1e-9);
          const roundTrip = sourceToTransformed(point, source, geometry);
          expect(roundTrip.x).toBeCloseTo(x);
          expect(roundTrip.y).toBeCloseTo(y);
        }
      }
      const { region } = getGeometryViewport(source, geometry, Infinity, "full");
      const safe = resolveCropRect(source, geometry);
      expect(safe.x + safe.width / 2).toBeCloseTo(region.width / 2);
      expect(safe.y + safe.height / 2).toBeCloseTo(region.height / 2);
      expect(safe.width).toBeLessThan(region.width);
    },
  );

  test("maps rounded backing pixels through a letterboxed display without changing framing", () => {
    const geometry = { ...createPhotoGeometry(), straighteningDegrees: -10 };
    const preview = getGeometryViewport(landscape, geometry, 301);
    const output = getGeometryViewport(landscape, geometry);
    const full = getGeometryViewport(landscape, geometry, 301, "full");
    expect(preview.pixels).toEqual({ x: 0, y: 0, width: 301, height: 226 });
    expect(preview.region).toEqual(output.region);
    expect(full.region.width).toBeGreaterThan(preview.region.width);
    expect(getNaturalCropSize(landscape, geometry))
      .toEqual({ width: output.pixels.width, height: output.pixels.height });

    const box = { x: 20, y: 30, width: 602, height: 600 };
    const display = getContainedDisplayRect(preview.pixels, box);
    expect(display).toEqual({ x: 20, y: 104, width: 602, height: 452 });
    const point = { x: 200, y: 300 };
    const backingPoint = mapPoint(point, preview.region, preview.pixels);
    const displayedPoint = mapPoint(backingPoint, preview.pixels, display);
    const fromDisplay = mapPoint(displayedPoint, display, preview.pixels);
    const fromPreview = mapPoint(fromDisplay, preview.pixels, preview.region);
    expect(fromPreview.x).toBeCloseTo(point.x);
    expect(fromPreview.y).toBeCloseTo(point.y);
    const exportedPoint = mapPoint(point, output.region, output.pixels);
    expect(exportedPoint.x / output.pixels.width).toBeCloseTo(backingPoint.x / preview.pixels.width);
    expect(exportedPoint.y / output.pixels.height).toBeCloseTo(backingPoint.y / preview.pixels.height);
  });
});
