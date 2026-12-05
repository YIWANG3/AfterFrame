// What is left of today's save until R2's C7: an agent's edit (agent/renderBridge.js
// handleEdit). The editor saves its document (saveDocument.test.js).

import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  has: vi.fn(() => true),
  fileVersion: vi.fn(),
  processAndSave: vi.fn(async () => {}),
  quickRegister: vi.fn(async () => ({ asset_id: "saved" })),
  saveImage: vi.fn(async () => {}),
  overwriteOriginal: vi.fn(async () => ({ path: "/photos/photo.jpg", catalog: { asset_id: "photo" } })),
}));
vi.mock("../../../api", () => ({ default: api }));
vi.mock("./drawLayers", () => ({ loadLayerFonts: async () => {} }));
// The "file" of a save: a copy of the output's pixels, which are let go after.
const encodeCanvas = vi.hoisted(() => vi.fn());
vi.mock("./encodeCanvas", () => ({ encodeCanvas }));

const { saveEditedImage } = await import("./saveImage");

// A cropped photo, nothing on it. No picture to draw: a save that is not the
// native one says so.
const CROP = { x: 0, y: 0, width: 0.5, height: 1 };
const edit = (patch = {}) => ({
  savePath: "/out/photo_edited.jpg", sourcePath: "/photos/photo.jpg", sourceImage: null, transformedPreview: null,
  quarterTurns: 1, freeAngle: 0, flipX: true, flipY: false, normalizedCrop: CROP,
  canvasPad: { top: 0, right: 0, bottom: 0, left: 0 }, layers: [], isLayerRenderable: () => true, ...patch,
});

beforeEach(() => {
  vi.clearAllMocks();
  api.has.mockReturnValue(true);
});

describe("an edit that is only geometry", () => {
  it("is cut by the main process out of the photo's own file", async () => {
    expect(await saveEditedImage(edit())).toEqual({ assetId: "saved" });
    expect(api.processAndSave).toHaveBeenCalledTimes(1);
    expect(api.processAndSave.mock.calls[0][0]).toMatchObject({
      sourcePath: "/photos/photo.jpg", savePath: "/out/photo_edited.jpg", quarterTurns: 1, flipX: true, crop: CROP,
    });
    // A version of the file it is cut from, or of the RAW that is a picture of.
    expect(api.quickRegister).toHaveBeenCalledWith("/out/photo_edited.jpg", "/photos/photo.jpg");
    await saveEditedImage(edit({ originPath: "/photos/photo.cr3" }));
    expect(api.quickRegister).toHaveBeenLastCalledWith("/out/photo_edited.jpg", "/photos/photo.cr3");
  });

  for (const [name, patch] of [
    ["a layer", { layers: [{ id: "t", type: "text" }] }],
    ["margins", { canvasPad: { top: 0, right: 0, bottom: 0.1, left: 0 } }],
    ["a canvas ratio", { canvasAspect: "1:1" }],
    ["a LUT", { gradeContent: async (canvas) => canvas }],
    ["no file", { sourcePath: null }],
  ]) {
    it(`not with ${name}`, async () => {
      await expect(saveEditedImage(edit(patch))).rejects.toThrow("Image not loaded");
      expect(api.processAndSave).not.toHaveBeenCalled();
    });
  }

  it("nor where there is no main process to do it (the web)", async () => {
    api.has.mockReturnValue(false);
    await expect(saveEditedImage(edit())).rejects.toThrow("Image not loaded");
    expect(api.processAndSave).not.toHaveBeenCalled();
  });

  it("which has no pictures to wait for", async () => {
    const loadLayerPictures = vi.fn();
    await saveEditedImage(edit({ loadLayerPictures }));
    expect(api.processAndSave).toHaveBeenCalledTimes(1);
    expect(loadLayerPictures).not.toHaveBeenCalled();
  });
});
