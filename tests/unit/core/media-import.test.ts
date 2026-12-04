import { describe, expect, test } from "vitest";
import { parseSessionId, validateMediaFile } from "../../../src/core/media-import";

describe("media import", () => {
  test("parses only session URLs", () => {
    expect(parseSessionId("/session/1234-abcd")).toBe("1234-abcd");
    expect(parseSessionId("/session/1234-abcd/")).toBe("1234-abcd");
    expect(parseSessionId("/media-editor/session/1234-abcd")).toBe("1234-abcd");
    expect(parseSessionId("/")).toBeNull();
    expect(parseSessionId("/session/not valid")).toBeNull();
  });

  test("rejects empty image files", () => {
    const file = new File([], "empty.jpg", { type: "image/jpeg" });
    expect(() => validateMediaFile(file)).toThrow("The selected file is empty.");
  });

  test("rejects unsupported file types", () => {
    const file = new File(["not-media"], "notes.txt", { type: "text/plain" });
    expect(() => validateMediaFile(file)).toThrow(
      "Only photo or video files are supported.",
    );
  });

  test("accepts image and video MIME types", () => {
    expect(() =>
      validateMediaFile(new File(["image"], "photo.jpg", { type: "image/jpeg" })),
    ).not.toThrow();
    expect(() =>
      validateMediaFile(new File(["video"], "clip.mp4", { type: "video/mp4" })),
    ).not.toThrow();
  });
});
