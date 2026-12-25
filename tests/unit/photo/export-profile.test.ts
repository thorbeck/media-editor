import { describe, expect, test } from "vitest";
import { DESTINATION_PROFILES, getExportLayout } from "../../../src/photo/export-profile";

describe("photo export profiles", () => {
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
