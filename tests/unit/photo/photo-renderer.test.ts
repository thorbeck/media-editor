import { describe, expect, test } from "vitest";
import { fitWithin, getSpatialFilterScale } from "../../../src/photo/photo-renderer";
import {
  createPhotoGeometry,
  getNaturalCropSize,
  getRotatedSourceSize,
  getStraightenedCanvasSize,
  resolveCropRect,
  rotatePhotoGeometry,
  setCropAspect,
} from "../../../src/photo/photo-geometry";
import { estimatePhotoTilt } from "../../../src/photo/photo-auto-align";

function createFixturePixels(
  width: number,
  height: number,
  draw: (pixels: Uint8ClampedArray, x: number, y: number) => void,
): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      draw(pixels, x, y);
    }
  }
  return pixels;
}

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

describe("photo automatic alignment", () => {
  test("straightens a consistent 3-degree horizontal horizon fixture", () => {
    const width = 320;
    const height = 240;
    const pixels = createFixturePixels(width, height, (result, x, y) => {
      const slope = 3 * Math.PI / 180;
      const lineY = Math.round(height / 2 + (x - width / 2) * Math.tan(slope));
      const isLine = Math.abs(y - lineY) <= 2;
      const value = isLine ? 220 : 35;
      const index = (y * width + x) * 4;
      result[index] = value;
      result[index + 1] = value;
      result[index + 2] = value;
      result[index + 3] = 255;
    });

    const result = estimatePhotoTilt(pixels, width, height);
    expect(result.applied).toBe(true);
    expect(Math.abs(result.angle)).toBeGreaterThanOrEqual(0.35);
    expect(Math.abs(result.angle)).toBeLessThanOrEqual(5);
  });

  test("rejects low-detail and intentionally diagonal fixtures", () => {
    const width = 320;
    const height = 240;
    const blank = createFixturePixels(width, height, (pixels, x, y) => {
      const index = (y * width + x) * 4;
      const value = 128;
      pixels[index] = value;
      pixels[index + 1] = value;
      pixels[index + 2] = value;
      pixels[index + 3] = 255;
    });
    expect(estimatePhotoTilt(blank, width, height).applied).toBe(false);

    const diagonal = createFixturePixels(width, height, (pixels, x, y) => {
      const lineX = Math.round(width / 2 + (y - height / 2) * 0.36);
      const isLine = Math.abs(x - lineX) <= 2;
      const value = isLine ? 220 : 35;
      const index = (y * width + x) * 4;
      pixels[index] = value;
      pixels[index + 1] = value;
      pixels[index + 2] = value;
      pixels[index + 3] = 255;
    });
    expect(estimatePhotoTilt(diagonal, width, height).applied).toBe(false);
  });

  test("rejects conflicting horizontal and vertical evidence", () => {
    const width = 320;
    const height = 240;
    const pixels = createFixturePixels(width, height, (result, x, y) => {
      const horizontalY = Math.round(
        height / 2 + (x - width / 2) * Math.tan(3 * Math.PI / 180),
      );
      const verticalX = Math.round(
        width / 2 - (y - height / 2) * Math.tan(3 * Math.PI / 180),
      );
      const isLine =
        Math.abs(y - horizontalY) <= 2 ||
        Math.abs(x - verticalX) <= 2;
      const value = isLine ? 220 : 35;
      const index = (y * width + x) * 4;
      result[index] = value;
      result[index + 1] = value;
      result[index + 2] = value;
      result[index + 3] = 255;
    });

    const result = estimatePhotoTilt(pixels, width, height);
    expect(result.applied).toBe(false);
  });

  test("never returns a correction above 5 degrees", () => {
    const width = 320;
    const height = 240;
    const pixels = createFixturePixels(width, height, (result, x, y) => {
      const lineY = Math.round(
        height / 2 + (x - width / 2) * Math.tan(12 * Math.PI / 180),
      );
      const isLine = Math.abs(y - lineY) <= 2;
      const value = isLine ? 220 : 35;
      const index = (y * width + x) * 4;
      result[index] = value;
      result[index + 1] = value;
      result[index + 2] = value;
      result[index + 3] = 255;
    });

    const result = estimatePhotoTilt(pixels, width, height);
    expect(result.applied).toBe(false);
  });
});
