import { describe, expect, test, vi } from "vitest";
import { EditorEdits } from "../../../src/app/editor-edits";
import { createPhotoGeometry } from "../../../src/photo/photo-geometry";
import { createDefaultStyleSettings } from "../../../src/photo/style-config";

describe("editor drafts", () => {
  test("Tune previews changes without changing the committed export or saved default", () => {
    const saved = createDefaultStyleSettings();
    const edits = new EditorEdits(saved);
    edits.open("tune");
    edits.preview.style.strength = 17;
    edits.preview.style.style.exposure = 0.5;

    expect(edits.snapshot().style).toEqual(saved);
    expect(edits.close(false)).toBe(false);
    expect(edits.preview.style).toEqual(saved);
    expect(saved).toEqual(createDefaultStyleSettings());
  });

  test("Apply publishes a detached snapshot; a no-op Apply preserves the export", () => {
    const edits = new EditorEdits(createDefaultStyleSettings());
    const schedule = vi.fn();
    const apply = (): void => {
      if (edits.close(true)) schedule(edits.snapshot());
    };
    edits.open("crop");
    const draft = edits.preview;
    draft.geometry.crop.scale = 0.75;
    apply();

    const snapshot = edits.snapshot();
    draft.geometry.crop.scale = 0.25;
    edits.open("crop");
    expect(edits.preview.geometry.crop.scale).toBe(0.75);
    edits.preview.geometry.crop.scale = 0.6;
    edits.preview.geometry.crop.scale = 0.75;
    apply();

    expect(snapshot.geometry.crop.scale).toBe(0.75);
    expect(schedule).toHaveBeenCalledExactlyOnceWith(snapshot);
  });

  test("reset and undo are draft changes; Cancel restores imported alignment and its undo", () => {
    const source = createPhotoGeometry();
    const aligned = { ...source, straighteningDegrees: 3 };
    const edits = new EditorEdits(createDefaultStyleSettings(), aligned, source);
    edits.open("crop");
    edits.preview.geometry = createPhotoGeometry();
    edits.preview.alignmentUndo = null;
    edits.close(false);
    expect(edits.preview.geometry).toEqual(aligned);
    expect(edits.preview.alignmentUndo).toEqual(source);

    edits.open("crop");
    edits.preview.geometry = edits.preview.alignmentUndo!;
    edits.preview.alignmentUndo = null;
    expect(edits.close(true)).toBe(true);
    expect(edits.snapshot().geometry).toEqual(source);
    expect(edits.snapshot().alignmentUndo).toBeNull();
  });

  test("switching tools requires resolving the earlier draft without silently applying it", () => {
    const edits = new EditorEdits(createDefaultStyleSettings());
    edits.open("crop");
    edits.preview.geometry.aspect = "1:1";
    expect(() => edits.open("tune")).toThrow();
    edits.close(false);
    edits.open("tune");
    expect(edits.preview.geometry.aspect).toBe("original");
  });

  test.each([true, false])("late alignment cannot enter a reopened draft (Apply=%s)", async (apply) => {
    const edits = new EditorEdits(createDefaultStyleSettings());
    edits.open("crop");
    const isCurrent = edits.beginAsyncEdit("crop", () => true);
    const alignment = Promise.resolve(12).then((angle) => {
      if (isCurrent()) edits.preview.geometry.straighteningDegrees = angle;
    });
    edits.close(apply);
    edits.open("crop");
    await alignment;
    expect(edits.preview.geometry.straighteningDegrees).toBe(0);
  });

  test("reset and session replacement invalidate pending alignment independently", () => {
    const edits = new EditorEdits(createDefaultStyleSettings());
    let activeSession = edits;
    edits.open("crop");
    const isCurrentSession = () => activeSession === edits;
    const beforeReset = edits.beginAsyncEdit("crop", isCurrentSession);
    expect(beforeReset()).toBe(true);
    edits.invalidatePendingEdit();
    expect(beforeReset()).toBe(false);

    const beforeReplacement = edits.beginAsyncEdit("crop", isCurrentSession);
    expect(beforeReplacement()).toBe(true);
    activeSession = new EditorEdits(createDefaultStyleSettings());
    activeSession.open("crop");
    expect(beforeReplacement()).toBe(false);
  });
});
