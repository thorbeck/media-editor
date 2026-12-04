import { describe, expect, test } from "vitest";
import { fitWithin, getSpatialFilterScale } from "./photo-renderer";
import {
  createPhotoGeometry,
  getNaturalCropSize,
  getRotatedSourceSize,
  getStraightenedCanvasSize,
  resolveCropRect,
  rotatePhotoGeometry,
  setCropAspect,
} from "./photo-geometry";

describe("photo renderer sizing", () => {
  test("fits previews without upscaling", () => {
    expect(fitWithin(400, 300, 1200)).toEqual({ width: 400, height: 300 });
    expect(fitWithin(4000, 3000, 1200)).toEqual({ width: 1200, height: 900 });
  });

  test("scales spatial filter with render long edge", () => {
    const previewScale = getSpatialFilterScale(1200, 900);
    const exportScale = getSpatialFilterScale(4000, 3000);
    expect(exportScale).toBeGreaterThan(previewScale);
  });
});

describe("photo geometry", () => {
  test("uses oriented dimensions for portrait and landscape fixtures", () => {
    expect(getRotatedSourceSize({ width: 400, height: 600 }, 0)).toEqual({
      width: 400,
      height: 600,
    });
    expect(getRotatedSourceSize({ width: 400, height: 600 }, 1)).toEqual({
      width: 600,
      height: 400,
    });
    expect(getRotatedSourceSize({ width: 600, height: 400 }, 1)).toEqual({
      width: 400,
      height: 600,
    });
  });

  test("keeps selected landscape and portrait crops inside straightened bounds", () => {
    for (const source of [
      { width: 4000, height: 3000 },
      { width: 3000, height: 4000 },
    ]) {
      for (const aspect of ["1:1", "4:5", "9:16", "16:9"] as const) {
        const geometry = setCropAspect(
          { ...createPhotoGeometry(), straighteningDegrees: 12 },
          aspect,
        );
        const canvas = getStraightenedCanvasSize(source, geometry);
        const crop = resolveCropRect(source, geometry);
        expect(crop.x).toBeGreaterThanOrEqual(0);
        expect(crop.y).toBeGreaterThanOrEqual(0);
        expect(crop.x + crop.width).toBeLessThanOrEqual(canvas.width);
        expect(crop.y + crop.height).toBeLessThanOrEqual(canvas.height);
      }
    }
  });

  test("uses only natural resolution and does not upscale an original crop", () => {
    const source = { width: 4000, height: 3000 };
    const geometry = createPhotoGeometry();
    expect(getNaturalCropSize(source, geometry)).toEqual({
      width: 4000,
      height: 3000,
    });

    const cropped = setCropAspect(geometry, "16:9");
    expect(getNaturalCropSize(source, cropped)).toEqual({
      width: 4000,
      height: 2250,
    });
  });

  test("quarter turns swap dimensions and retain a valid crop", () => {
    const source = { width: 400, height: 600 };
    const rotated = rotatePhotoGeometry(createPhotoGeometry(), true);
    const crop = resolveCropRect(source, rotated);
    const canvas = getStraightenedCanvasSize(source, rotated);

    expect(getRotatedSourceSize(source, rotated.rotationTurns)).toEqual({
      width: 600,
      height: 400,
    });
    expect(crop.x + crop.width).toBeLessThanOrEqual(canvas.width);
    expect(crop.y + crop.height).toBeLessThanOrEqual(canvas.height);
  });
});
