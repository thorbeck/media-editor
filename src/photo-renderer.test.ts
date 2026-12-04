import { describe, expect, test } from "vitest";
import { fitWithin, getSpatialFilterScale } from "./photo-renderer";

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
