// A document saved (saveDocument.js): which way, with what, and what it ends in. Every
// corpus document is held to the save before it call by call in
// saveDocument.parity.test.js; these are its ways one by one.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recorder } from "./testing/recordingContext";

const api = vi.hoisted(() => ({
  has: vi.fn(() => true),
  fileVersion: vi.fn(async () => "as loaded"),
  processAndSave: vi.fn(async ({ savePath }) => ({ path: savePath, width: 840, height: 640 })),
  quickRegister: vi.fn(async () => ({ asset_id: "saved" })),
  saveImage: vi.fn(async () => {}),
  overwriteOriginal: vi.fn(async () => ({ catalog: { asset_id: "photo" } })),
}));
vi.mock("../../../api", () => ({ default: api }));
const encodeCanvas = vi.hoisted(() => vi.fn(async () => "bytes"));
vi.mock("./encodeCanvas", () => ({ encodeCanvas }));

const { saveDocument } = await import("./saveDocument");
const { photoOf } = await import("../doc/commands");
const { createTransition } = await import("../doc/transition");
const { OverwriteRefused } = await import("../overwriteRefused");
const { layerDrawer } = await import("./drawLayers");
const { corpusEnv, layerGroups, sourceGroups } = await import("./testing/saveCorpus");

// A 1200 × 800 photo cropped to 840 × 640, as is (`bare`), with a text, with a LUT.
const bare = sourceGroups().read().find(({ name }) => name === "source/changed-bare");
const text = layerGroups().photo()[0];
const [graded] = layerGroups().lut();

let r;
beforeEach(() => {
  vi.clearAllMocks();
  api.has.mockReturnValue(true);
  r = recorder();
  vi.stubGlobal("document", r.document);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** What the editor gives saveDocument for a corpus entry, and its photo. */
function envOf(entry, { picture = r.picture("photo", entry.s1.w, entry.s1.h), version = "as loaded", ...more } = {}) {
  const transition = createTransition({ s1: entry.s1, blobs: entry.blobs, env: () => corpusEnv(entry.exif) });
  const { sid } = photoOf(entry.doc).source;
  return {
    layout: transition.layoutOf(entry.doc),
    sources: { [sid]: { picture, pixelPath: "/photos/photo.jpg", version } },
    blobs: entry.blobs,
    pictures: layerDrawer(new Map()),
    grade: (lut) => lut && (async (canvas) => canvas),
    ...more,
  };
}
const AS = { savePath: "/out/photo_edited.png" };
// `bare`'s crop by its corner, as the document's centred box gives it back.
const CROP = { x: expect.closeTo(0.1, 12), y: expect.closeTo(0.05, 12), width: expect.closeTo(0.7, 12), height: expect.closeTo(0.8, 12) };
const OVER = { savePath: "/photos/photo.jpg", overwrite: { id: "1", restore: false, tooLargeLabel: "too large" } };

describe("a document that is the photo turned and cut", () => {
  it("is cut by the main process out of the photo's own file, at the quality of the document", async () => {
    const saved = await saveDocument(bare.doc, envOf(bare), { ...AS, originPath: "/photos/photo.cr3" });
    expect(saved).toEqual({
      assetId: "saved", asset: { asset_id: "saved" }, catalog: null, path: AS.savePath, width: 840, height: 640,
      route: "sharp", encode: { format: "png", quality: 92 },
    });
    expect(api.processAndSave.mock.calls).toEqual([[{
      sourcePath: "/photos/photo.jpg", savePath: AS.savePath,
      quarterTurns: 0, freeAngle: 0, flipX: false, flipY: false, crop: CROP, quality: 92,
    }]]);
    expect(api.quickRegister.mock.calls).toEqual([[AS.savePath, "/photos/photo.cr3"]]);
    expect(encodeCanvas).not.toHaveBeenCalled();
  });

  it("is drawn on a canvas where the main process cannot read the file, and says so", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    api.processAndSave.mockRejectedValueOnce(new Error("unsupported image format"));
    const saved = await saveDocument(bare.doc, envOf(bare), AS);
    expect(saved).toMatchObject({ route: "canvas", width: 840, height: 640, assetId: "saved" });
    expect(error.mock.calls[0][0]).toBe("[saveImage] Native sharp save failed, falling back to canvas:");
    expect(api.saveImage).toHaveBeenCalledTimes(1);
  });

  it("is drawn on a canvas where another program wrote the file since, and where there is no main process", async () => {
    api.fileVersion.mockResolvedValueOnce("written since");
    expect(await saveDocument(bare.doc, envOf(bare), AS)).toMatchObject({ route: "canvas" });
    api.has.mockImplementation((name) => name !== "processAndSave");
    expect(await saveDocument(bare.doc, envOf(bare), AS)).toMatchObject({ route: "canvas" });
    expect(api.processAndSave).not.toHaveBeenCalled();
  });

  it("over the photo is cut by the main process, which does not fall back to a canvas", async () => {
    expect(await saveDocument(bare.doc, envOf(bare), OVER)).toMatchObject({ assetId: "photo", catalog: { asset_id: "photo" }, route: "sharp" });
    expect(api.overwriteOriginal.mock.calls).toEqual([["1", { transform: { quarterTurns: 0, freeAngle: 0, flipX: false, flipY: false, crop: CROP } }]]);
    api.overwriteOriginal.mockRejectedValueOnce(new Error("sharp"));
    await expect(saveDocument(bare.doc, envOf(bare), OVER)).rejects.toThrow("sharp");
    api.overwriteOriginal.mockResolvedValueOnce({ refused: "changed" });
    const refused = await saveDocument(bare.doc, envOf(bare), OVER).catch((err) => err);
    expect(refused).toBeInstanceOf(OverwriteRefused);
    expect(api.saveImage).not.toHaveBeenCalled();
    expect(api.processAndSave).not.toHaveBeenCalled();
  });

  it("with every edit undone is the photo's held copy put back, nothing drawn or planned", async () => {
    const saved = await saveDocument(text.doc, { api }, { ...OVER, overwrite: { ...OVER.overwrite, restore: true } });
    expect(saved).toMatchObject({ assetId: "photo", route: "original" });
    expect(api.overwriteOriginal.mock.calls).toEqual([["1", { original: true }]]);
    expect(r.log).toEqual([]);
  });
});

describe("a document with more on it than the photo", () => {
  it("is drawn on a canvas, encoded as its path says, and written with the photo's metadata", async () => {
    const saved = await saveDocument(text.doc, envOf(text), { ...AS, metadataPath: "/photos/photo.cr3" });
    expect(saved).toMatchObject({ route: "canvas", width: 1080, height: 680, encode: { format: "png", quality: 92 }, assetId: "saved" });
    expect(api.processAndSave).not.toHaveBeenCalled();
    expect(encodeCanvas.mock.calls[0].slice(1)).toEqual(["image/png", undefined]);
    expect(api.saveImage.mock.calls).toEqual([[AS.savePath, "bytes", "/photos/photo.cr3"]]);
    expect(api.quickRegister.mock.calls).toEqual([[AS.savePath, "/photos/photo.jpg"]]);
    await saveDocument(text.doc, envOf(text), { savePath: "/out/photo_edited.webp" });
    expect(encodeCanvas.mock.calls[1].slice(1)).toEqual(["image/webp", 0.92]);
    await saveDocument(text.doc, envOf(text), { ...AS, format: "jpeg", quality: 80 });
    expect(encodeCanvas.mock.calls[2].slice(1)).toEqual(["image/jpeg", 0.8]);
  });

  it("fails with what failed while it was drawn: it is not tried another way", async () => {
    const pictures = { ...layerDrawer(new Map()), drawLayersToCtx: () => { throw new Error("out of memory"); } };
    await expect(saveDocument(text.doc, envOf(text, { pictures }), AS)).rejects.toThrow("out of memory");
    await expect(saveDocument(text.doc, envOf(text, { pictures }), OVER)).rejects.toThrow("out of memory");
    expect(api.saveImage).not.toHaveBeenCalled();
    expect(api.overwriteOriginal).not.toHaveBeenCalled();
    expect(api.processAndSave).not.toHaveBeenCalled();
  });

  it("is not saved without the photo's picture, nor written over the photo from a smaller one", async () => {
    await expect(saveDocument(text.doc, envOf(text, { picture: null }), AS)).rejects.toThrow("Image not loaded");
    const small = Object.assign(r.picture("photo", 660, 440), { downsampled: true });
    await expect(saveDocument(text.doc, envOf(text, { picture: small }), OVER)).rejects.toThrow("too large");
    expect(api.overwriteOriginal).not.toHaveBeenCalled();
    // Saved as a new file, it is the smaller picture's size.
    expect(await saveDocument(text.doc, envOf(text, { picture: small }), AS)).toMatchObject({ route: "canvas", width: 594, height: 374 });
  });

  it("with a LUT is not drawn by a build that has none, nor saved by the main process", async () => {
    await expect(saveDocument(graded.doc, envOf(graded, { capabilities: { lut: false } }), AS)).rejects.toThrow(/no-executor/);
    expect(api.processAndSave).not.toHaveBeenCalled();
    expect(await saveDocument(graded.doc, envOf(graded), AS)).toMatchObject({ route: "canvas" });
  });
});

describe("the catalog's record of the file", () => {
  it("is a nice-to-have for the editor, which has saved the file all the same", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    api.quickRegister.mockRejectedValueOnce(new Error("no catalog"));
    expect(await saveDocument(bare.doc, envOf(bare), AS)).toMatchObject({ assetId: null, asset: null, route: "sharp" });
    expect(warn.mock.calls[0][0]).toBe("[saveImage] quickRegister skipped:");
  });

  it("is required of an agent's: a file that is not in the catalog is no save, and not saved again", async () => {
    const required = { ...AS, register: "required" };
    api.quickRegister.mockRejectedValueOnce(new Error("no catalog"));
    await expect(saveDocument(bare.doc, envOf(bare), required)).rejects.toThrow(/is not in the catalog: no catalog/);
    api.quickRegister.mockResolvedValueOnce({ asset_id: null });
    await expect(saveDocument(text.doc, envOf(text), required)).rejects.toThrow(/is not in the catalog/);
    expect(api.processAndSave).toHaveBeenCalledTimes(1);
    expect(api.saveImage).toHaveBeenCalledTimes(1);
  });
});
