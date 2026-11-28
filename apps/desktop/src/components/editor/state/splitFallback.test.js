import { describe, expect, it, vi } from "vitest";

vi.mock("../../../api", () => ({ default: {} }));
const { canvasFallbackAllowed } = await import("./useSplitExport");

// A split whose native (sharp) export failed is cut on the canvas only for
// an original sharp has no decoder for, and only from a full-size picture.
describe("canvas fallback after a failed native split", () => {
  it("is taken for HEIF and Photoshop originals, any case, any folder", () => {
    for (const p of ["/a/IMG_1.HEIC", "/a/x.heif", "/a/x.hif", "/a/x.psd", "C:\\Photos\\x.PSD"]) {
      expect(canvasFallbackAllowed(p, {}), p).toBe(true);
    }
  });

  it("is not taken for formats sharp reads: their failure has another cause", () => {
    for (const p of ["/a/x.tif", "/a/x.TIFF", "/a/x.jpg", "/a/x.png", "/a/x.webp", "/a/x.cr3", "/a/noext", null]) {
      expect(canvasFallbackAllowed(p, {}), String(p)).toBe(false);
    }
  });

  it("is not taken from the preview-size picture the editor falls back to", () => {
    expect(canvasFallbackAllowed("/a/IMG_1.HEIC", { downsampled: true })).toBe(false);
    expect(canvasFallbackAllowed("/a/IMG_1.HEIC", null)).toBe(true);
  });
});
