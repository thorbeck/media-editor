import { describe, expect, test, vi } from "vitest";
import { DESTINATION_PROFILES, getExportLayout } from "../../../src/photo/export-profile";

import { drawPhotoDestination } from "../../../src/photo/photo-export";

describe("photo export profiles", () => {
  test("preview and export draw the same centered region in their respective source pixels", () => {
    const drawImage = vi.fn();
    const target = { getContext: () => ({ drawImage }) } as unknown as HTMLCanvasElement;
    const natural = { width: 4000, height: 3000 };
    const preview = { width: 1200, height: 900 } as HTMLCanvasElement;
    const original = natural as HTMLCanvasElement;
    const profile = DESTINATION_PROFILES.instagram;

    drawPhotoDestination(preview, target, natural, profile, 1200);
    expect(drawImage).toHaveBeenLastCalledWith(preview, 240, 0, 720, 900, 0, 0, 960, 1200);

    drawPhotoDestination(original, target, natural, profile);
    expect(drawImage).toHaveBeenLastCalledWith(original, 800, 0, 2400, 3000, 0, 0, 1080, 1350);
  });
  test("centers destination crops and fits within both output dimensions", () => {
    expect(getExportLayout({ width: 4000, height: 3000 }, DESTINATION_PROFILES.instagram)).toEqual({
      crop: { x: 800, y: 0, width: 2400, height: 3000 },
      size: { width: 1080, height: 1350 },
    });
    expect(getExportLayout({ width: 4000, height: 3000 }, DESTINATION_PROFILES.snapchat)).toEqual({
      crop: { x: 1156.25, y: 0, width: 1687.5, height: 3000 },
      size: { width: 1080, height: 1920 },
    });
  });

  test("preserves the current crop and never upscales", () => {
    expect(getExportLayout({ width: 400, height: 300 }, {
      ...DESTINATION_PROFILES.instagram, aspect: "current",
    })).toEqual({
      crop: { x: 0, y: 0, width: 400, height: 300 },
      size: { width: 400, height: 300 },
    });
  });
});
