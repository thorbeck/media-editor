import { describe, expect, test } from "vitest";
import { dragCrop, hitCrop, straightenCrop, turnCrop } from "../../../src/app/crop-interaction";
import {
  createPhotoGeometry,
  getContainedDisplayRect,
  getGeometryViewport,
  mapPoint,
  resolveCropRect,
  setCropAspect,
  setCropRect,
  transformedToSource,
} from "../../../src/photo/crop-geometry";

const source = { width: 1200, height: 800 };
const free = { ...createPhotoGeometry(), aspect: "free" as const };

describe("photo crop interaction", () => {
  test("distinguishes corners, edges, and the interior even on a small frame", () => {
    const frame = { x: 100, y: 150, width: 20, height: 30 };
    expect(hitCrop(frame, { x: 89, y: 142 }, 22)).toEqual({ x: -1, y: -1 });
    expect(hitCrop(frame, { x: 121, y: 165 }, 22)).toEqual({ x: 1, y: 0 });
    expect(hitCrop(frame, { x: 110, y: 165 }, 22)).toEqual({ x: 0, y: 0 });
    expect(hitCrop(frame, { x: 150, y: 165 }, 22)).toBeNull();
  });

  test("resizes one free dimension and keeps the opposite edge fixed", () => {
    const rect = { x: 200, y: 100, width: 500, height: 450 };
    const right = dragCrop(source, free, rect, { x: 1, y: 0 }, { x: 5000, y: 40 });
    expect(right.x).toBe(200);
    expect(right.y).toBe(100);
    expect(right.height).toBe(450);
    expect(right.width).toBeCloseTo(1000, 2);
    expect(dragCrop(source, free, rect, { x: -1, y: 0 }, { x: 2000, y: 0 }, 25))
      .toEqual({ x: 675, y: 100, width: 25, height: 450 });
  });

  test.each([-23, 17])("keeps locked edge and corner drags inside a straightened photo (%s°)", (angle) => {
    const geometry = setCropAspect(setCropRect(source, { ...free, straighteningDegrees: angle },
      { x: 500, y: 400, width: 200, height: 180 }), "9:16", source);
    const rect = resolveCropRect(source, geometry);
    for (const handle of [{ x: 1, y: 0 }, { x: 1, y: 1 }] as const) {
      const next = dragCrop(source, geometry, rect, handle, { x: 1300, y: 900 });
      expect(next.width).toBeGreaterThan(rect.width);
      expect(next.width / next.height).toBeCloseTo(9 / 16);
      expect(next.x).toBeCloseTo(rect.x);
      for (const x of [next.x, next.x + next.width]) {
        for (const y of [next.y, next.y + next.height]) {
          const point = transformedToSource({ x, y }, source, geometry);
          expect(point.x).toBeGreaterThanOrEqual(-1e-6);
          expect(point.y).toBeGreaterThanOrEqual(-1e-6);
          expect(point.x).toBeLessThanOrEqual(source.width + 1e-6);
          expect(point.y).toBeLessThanOrEqual(source.height + 1e-6);
        }
      }
    }
  });

  test("keeps the locked crop size through four turns when it fits", () => {
    const geometry = setCropRect(source, { ...free, aspect: "9:16" },
      { x: 350, y: 220, width: 180, height: 320 });
    const start = resolveCropRect(source, geometry);
    let turned = geometry;
    for (let i = 0; i < 4; i++) {
      turned = turnCrop(source, turned);
      const rect = resolveCropRect(source, turned);
      expect(rect.width).toBeCloseTo(start.width);
      expect(rect.height).toBeCloseTo(start.height);
    }
    expect(resolveCropRect(source, turned).x).toBeCloseTo(start.x);
    expect(resolveCropRect(source, turned).y).toBeCloseTo(start.y);
  });

  test("straightening keeps a fitting crop centered on the same source content", () => {
    const geometry = setCropRect(source, free, { x: 300, y: 240, width: 150, height: 200 });
    const next = straightenCrop(source, geometry, -25);
    const rect = resolveCropRect(source, next);
    const center = transformedToSource({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }, source, next);
    expect(center.x).toBeCloseTo(375);
    expect(center.y).toBeCloseTo(340);
    expect(rect.width).toBeCloseTo(150);
    expect(rect.height).toBeCloseTo(200);
  });

  test("maps a letterboxed drag to the same crop region used for output", () => {
    const full = getGeometryViewport(source, free, 800, "full");
    const display = getContainedDisplayRect(full.pixels, { x: 10, y: 40, width: 300, height: 500 });
    const start = mapPoint({ x: 60, y: 250 }, display, full.region);
    const end = mapPoint({ x: 85, y: 270 }, display, full.region);
    const rect = { x: 100, y: 100, width: 450, height: 650 };
    const moved = dragCrop(source, free, rect, { x: 0, y: 0 }, { x: end.x - start.x, y: end.y - start.y });
    const output = getGeometryViewport(source, setCropRect(source, free, moved));
    expect(output.region.x).toBeCloseTo(200);
    expect(output.region.y).toBeCloseTo(150);
    expect(output.pixels).toEqual({ x: 0, y: 0, width: 450, height: 650 });
  });
});
