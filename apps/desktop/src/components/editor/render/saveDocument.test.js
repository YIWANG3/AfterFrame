// A document saved (saveDocument.js): which way, with what, and what it ends in. Every call
// a save of the corpus makes is kept by saveDocument.calls.test.js; these are its ways one
// by one.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { geometryFromLegacy, mirrorGeometry, turnGeometry } from "../../../../shared/editGeometry.mjs";
import { photoPoint } from "../../../testing/photoPoint";
import { SoftCanvas } from "../../../testing/softCanvas";
import { recorder } from "./testing/recordingContext";

const api = vi.hoisted(() => ({
  has: vi.fn(() => true),
  fileVersion: vi.fn(async () => "as loaded"),
  processAndSave: vi.fn(async ({ savePath }) => ({ path: savePath, width: 840, height: 640 })),
  processAndSavePanels: vi.fn(),
  quickRegister: vi.fn(async () => ({ asset_id: "saved" })),
  saveImage: vi.fn(async () => {}),
  overwriteOriginal: vi.fn(async () => ({ catalog: { asset_id: "photo" } })),
}));
vi.mock("../../../api", () => ({ default: api }));
const encodeCanvas = vi.hoisted(() => vi.fn(async () => "bytes"));
vi.mock("./encodeCanvas", () => ({ encodeCanvas }));

const { saveDocument } = await import("./saveDocument");
const { LayerTooLarge } = await import("./layerCut");
const { testHooksInPlace } = await import("../../../testing/testHooksInPlace");
const { createBoardLayout } = await import("../doc/boardLayout");
const { photoOf } = await import("../doc/commands");
const { OverwriteRefused } = await import("../overwriteRefused");
const { layerDrawer } = await import("./drawLayers");
const { corpusEnv, geometryGroups, layerGroups, marginGroups, sourceGroups } = await import("./testing/saveCorpus");
const { resolveArtboard } = await import("../doc/layout");
const { setExportScale } = await import("../doc/artboardCommands");
const { photoDoc } = await import("../doc/photoDoc");
const { newPicture, newText } = await import("../doc/newNodes");
const { takeSource } = await import("../doc/photoSources");
const { EXIF, envOf: frameEnvOf } = await import("../doc/testing/todaysFrame");
const { turnEdit } = await import("../state/cropGestures");
const { having, opened, put } = await import("../doc/testing/edit");
const { createStickerLayer } = await import("../textState");
const { resolveSlices, setSliceCount, sliceWindows } = await import("../doc/slices");
const { setShown } = await import("../doc/layerCommands");
const { boxToPx } = await import("../../../../shared/editGeometry.mjs");
const { windowsOf } = await import("../../../../shared/splitGeometry.mjs");
const { edgeGroups } = await import("./testing/saveCorpus");
const { framed } = await import("../doc/testing/boardEdit");

const hooks = testHooksInPlace();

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
  const layouts = createBoardLayout({ s1: entry.s1, blobs: entry.blobs, env: () => corpusEnv(entry.exif) });
  const { sid } = photoOf(entry.doc).source;
  return {
    layout: layouts.layoutOf(entry.doc),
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
// The whole pixels the plan cuts of its 1200 × 800, which the main process holds the file's to.
const LATTICE = { expected: { extract: { left: 120, top: 40, width: 840, height: 640 }, bounds: { width: 1200, height: 800 } } };
const OVER = { savePath: "/photos/photo.jpg", overwrite: { id: "1", restore: false }, tooLargeLabel: "too large" };

describe("a document that is the photo turned and cut", () => {
  it("is cut by the main process out of the photo's own file, at the quality of the document", async () => {
    const saved = await saveDocument(bare.doc, envOf(bare), { ...AS, originPath: "/photos/photo.cr3" });
    expect(saved).toEqual({
      assetId: "saved", asset: { asset_id: "saved" }, catalog: null, path: AS.savePath, width: 840, height: 640,
      route: "sharp", encode: { format: "png", quality: 92 }, smaller: null,
    });
    expect(api.processAndSave.mock.calls).toEqual([[{
      sourcePath: "/photos/photo.jpg", savePath: AS.savePath,
      quarterTurns: 0, freeAngle: 0, flipX: false, flipY: false, crop: CROP, lattice: LATTICE, quality: 92,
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

  // Cut out of it, the edit would be of another picture than the one on screen.
  it("nor out of a file that another program wrote after the editor loaded it", async () => {
    api.fileVersion.mockResolvedValueOnce("as loaded");
    expect(await saveDocument(bare.doc, envOf(bare), AS)).toMatchObject({ route: "sharp" });
    expect(api.fileVersion.mock.calls).toEqual([["/photos/photo.jpg"]]);
    expect(api.processAndSave).toHaveBeenCalledTimes(1);
    api.fileVersion.mockResolvedValueOnce("another");
    expect(await saveDocument(bare.doc, envOf(bare), AS)).toMatchObject({ route: "canvas" });
    api.fileVersion.mockRejectedValueOnce(new Error("gone"));
    expect(await saveDocument(bare.doc, envOf(bare), AS)).toMatchObject({ route: "canvas" });
    expect(api.processAndSave).toHaveBeenCalledTimes(1);
    // An edit that doesn't say which version it is of (an agent's) isn't asked about.
    await saveDocument(bare.doc, envOf(bare, { version: null }), AS);
    expect(api.fileVersion).toHaveBeenCalledTimes(3);
    expect(api.processAndSave).toHaveBeenCalledTimes(2);
  });

  it("which has no pictures to wait for", async () => {
    const loadLayerPictures = vi.fn();
    await saveDocument(bare.doc, envOf(bare, { pictures: { ...layerDrawer(new Map()), loadLayerPictures } }), AS);
    expect(api.processAndSave).toHaveBeenCalledTimes(1);
    expect(loadLayerPictures).not.toHaveBeenCalled();
  });

  it("over the photo is cut by the main process, which does not fall back to a canvas", async () => {
    expect(await saveDocument(bare.doc, envOf(bare), OVER)).toMatchObject({ assetId: "photo", catalog: { asset_id: "photo" }, route: "sharp" });
    expect(api.overwriteOriginal.mock.calls).toEqual([["1", { transform: { quarterTurns: 0, freeAngle: 0, flipX: false, flipY: false, crop: CROP, lattice: LATTICE }, quality: 92 }]]);
    api.overwriteOriginal.mockRejectedValueOnce(new Error("sharp"));
    await expect(saveDocument(bare.doc, envOf(bare), OVER)).rejects.toThrow("sharp");
    api.overwriteOriginal.mockResolvedValueOnce({ refused: "changed" });
    const refused = await saveDocument(bare.doc, envOf(bare), OVER).catch((err) => err);
    expect(refused).toBeInstanceOf(OverwriteRefused);
    expect(refused.reason).toBe("changed");
    expect(api.saveImage).not.toHaveBeenCalled();
    expect(api.processAndSave).not.toHaveBeenCalled();
    // The photo's own record is brought up to date, no version is added.
    expect(api.quickRegister).not.toHaveBeenCalled();
  });

  it("over a photo the catalog doesn't have, or couldn't take in, is saved all the same", async () => {
    api.overwriteOriginal.mockResolvedValueOnce({ path: "/photos/photo.jpg", catalog: null });
    expect(await saveDocument(bare.doc, envOf(bare), OVER)).toMatchObject({ assetId: null, catalog: null });
    api.overwriteOriginal.mockResolvedValueOnce({ path: "/photos/photo.jpg", catalog: { status: "not_in_catalog", asset_id: null } });
    expect((await saveDocument(bare.doc, envOf(bare), OVER)).assetId).toBe(null);
  });

  it("with every edit undone is the photo's held copy put back, nothing drawn or planned", async () => {
    const saved = await saveDocument(text.doc, { api }, { ...OVER, overwrite: { ...OVER.overwrite, restore: true } });
    expect(saved).toMatchObject({ assetId: "photo", route: "original" });
    expect(api.overwriteOriginal.mock.calls).toEqual([["1", { original: true }]]);
    expect(r.log).toEqual([]);
  });
});

// An overlay's logo that could not be read leaves the photo alone: the main process cuts that.
describe("a frame's logos that could not be read", () => {
  const without = (entry, count = 2) => {
    const env = envOf(entry);
    const wantedLogos = Object.fromEntries(Array.from({ length: 3 }, (_, i) => [`frame/${i}`, i ? { key: `k${i}` } : null]));
    if (!count) delete wantedLogos["frame/0"];
    return { ...env, layout: { ...env.layout, wantedLogos }, logoError: ({ key }) => (key === "k1" && count > 1 ? new Error("unread") : null) };
  };

  it("are counted whichever way a file is made, and nothing is said where there are none", async () => {
    expect(await saveDocument(bare.doc, without(bare), AS)).toMatchObject({ route: "sharp", missingLogos: 2 });
    expect(await saveDocument(text.doc, without(text, 1), AS)).toMatchObject({ route: "canvas", missingLogos: 1 });
    for (const entry of [bare, text]) expect(await saveDocument(entry.doc, without(entry, 0), AS)).not.toHaveProperty("missingLogos");
  });

  it("are not said of an overwrite, which goes on as it did", async () => {
    for (const entry of [bare, text]) {
      const saved = await saveDocument(entry.doc, without(entry), OVER);
      expect(saved).not.toHaveProperty("missingLogos");
      expect(saved).toMatchObject({ logosLeftOut: 2 }); // for who asks whether all of it is in the file
      expect(await saveDocument(entry.doc, without(entry, 0), OVER)).not.toHaveProperty("logosLeftOut");
    }
    expect(api.overwriteOriginal).toHaveBeenCalledTimes(4);
  });

  it("are those that had failed when the file was made, also after the save was asked for", async () => {
    let error = null;
    const env = { ...without(text, 0), logoError: ({ key }) => (key === "k2" ? error : null) };
    const pictures = { ...env.pictures, loadLayerPictures: async (...args) => {
      error = new Error("unread");
      return env.pictures.loadLayerPictures(...args);
    } };
    expect(await saveDocument(text.doc, { ...env, pictures }, AS)).toMatchObject({ missingLogos: 1 });
  });

  // One on the artboard is in the plan, with nothing to draw of it, as a sticker without its file is.
  it("are not said to be stickers too, nor one that is off the artboard at all", async () => {
    const env = without(text);
    const pictures = { ...env.pictures, missing: () => ({ stickers: ["frame/0", "red"] }) };
    expect(await saveDocument(text.doc, { ...env, pictures }, AS)).toMatchObject({ missing: 1, missingLogos: 2 });
    expect(await saveDocument(text.doc, { ...env, pictures }, OVER)).toMatchObject({ missing: 2 });
    const off = { quad: [[9, 9], [10, 9], [10, 10], [9, 10]] };
    const layout = { ...env.layout, boxes: { ...env.layout.boxes, "frame/0": off, "frame/1": off } };
    const saved = await saveDocument(text.doc, { ...env, pictures, layout }, AS);
    expect(saved).toMatchObject({ missing: 1 });
    expect(saved).not.toHaveProperty("missingLogos");
  });
});

describe("a document with more on it than the photo", () => {
  it("is drawn on a canvas, encoded as its path says, and written with the photo's metadata", async () => {
    const saved = await saveDocument(text.doc, envOf(text), { ...AS, metadataPath: "/photos/photo.cr3" });
    expect(saved).toMatchObject({ route: "canvas", width: 1080, height: 680, encode: { format: "png", quality: 92 }, assetId: "saved" });
    expect(api.processAndSave).not.toHaveBeenCalled();
    expect(encodeCanvas.mock.calls[0].slice(1)).toEqual(["image/png", undefined]);
    // The EXIF the RAW's, the XMP the pixels' file's.
    expect(api.saveImage.mock.calls).toEqual([[AS.savePath, "bytes", "/photos/photo.jpg", { quality: 92, exifPath: "/photos/photo.cr3" }]]);
    expect(api.quickRegister.mock.calls).toEqual([[AS.savePath, "/photos/photo.jpg"]]);
    await saveDocument(text.doc, envOf(text), { ...AS, format: "jpeg", quality: 80 });
    expect(encodeCanvas.mock.calls[1].slice(1)).toEqual(["image/jpeg", 0.8]);
    expect(api.saveImage.mock.calls[1][3]).toEqual({ quality: 80 });
  });

  // R2 C5: the main process encodes a WebP itself, once, from the page's PNG, at the
  // quality asked for; the web build's download is the page's WebP.
  it("as a WebP is handed to the main process lossless, at the quality it is to be encoded at; the web build's is encoded by the page", async () => {
    const webp = { savePath: "/out/photo_edited.webp" };
    expect(await saveDocument(text.doc, envOf(text), { ...webp, quality: 40 })).toMatchObject({ route: "canvas", encode: { format: "webp", quality: 40 } });
    expect(encodeCanvas.mock.calls[0].slice(1)).toEqual(["image/png", undefined]);
    expect(api.saveImage.mock.calls[0]).toEqual([webp.savePath, "bytes", "/photos/photo.jpg", { quality: 40 }]);
    await saveDocument(text.doc, envOf(text), { savePath: "/photos/photo.webp", overwrite: OVER.overwrite });
    expect(encodeCanvas.mock.calls[1].slice(1)).toEqual(["image/png", undefined]);
    expect(api.overwriteOriginal.mock.calls[0][1]).toEqual({ bytes: "bytes", quality: 92 });
    api.has.mockImplementation((name) => name !== "processAndSave");
    await saveDocument(text.doc, envOf(text), webp);
    expect(encodeCanvas.mock.calls[2].slice(1)).toEqual(["image/webp", 0.92]);
  });

  it("fails with what failed while it was drawn: it is not tried another way", async () => {
    const pictures = { ...layerDrawer(new Map()), drawLayersToCtx: () => { throw new Error("out of memory"); } };
    await expect(saveDocument(text.doc, envOf(text, { pictures }), AS)).rejects.toThrow("out of memory");
    await expect(saveDocument(text.doc, envOf(text, { pictures }), OVER)).rejects.toThrow("out of memory");
    expect(api.saveImage).not.toHaveBeenCalled();
    expect(api.overwriteOriginal).not.toHaveBeenCalled();
    expect(api.processAndSave).not.toHaveBeenCalled();
  });

  // An old library sticker attached to the photo: its entry says 40 × 120, its file is
  // 112 × 192, the shape the stage shows it in. Its picture wholly under the artboard, the
  // shape it says a third on it: the save goes by the picture, as the stage does.
  it("leaves out a sticker attached to the photo that is wholly off the artboard in its picture's shape", async () => {
    const s1 = { w: 6000, h: 4000 };
    const onLibrary = (source) => (source?.kind === "library" ? { w: 112, h: 192 } : null);
    const edit = framed("bar-full", { s1, env: { pictureSize: onLibrary } });
    edit.margins({ bottom: 0.6 });
    const { size, photo: { box } } = edit.board.layoutOf(edit.doc);
    const y = (size.h - box.y) / box.h + (0.05 * (192 / 112) * 1.5) / 2 + 0.005;
    edit.attach(createStickerLayer({ stickerPath: `/library/${"0123456789".repeat(4)}.png`, naturalWidth: 40, naturalHeight: 120 }, { id: "old", x: 0.5, y, scale: 0.05 }));
    const { sid } = photoOf(edit.doc).source;
    const saved = async (more) => {
      const drawn = [];
      const pictures = { loadLayerPictures: async () => {}, drawLayersToCtx: (ctx, w, h, layers) => drawn.push(...layers.map(({ id }) => id)) };
      await saveDocument(edit.doc, {
        layout: edit.board.layoutOf(edit.doc), sources: { [sid]: { picture: r.picture("photo", s1.w, s1.h), pixelPath: "/photos/photo.jpg", version: "as loaded" } },
        blobs: edit.blobs, pictures, measure: (words) => words.length, ...more,
      }, AS);
      return drawn;
    };
    expect(await saved({ pictureSize: onLibrary })).not.toContain("old");
    expect(await saved({})).toContain("old");
  });

  it("is not saved without the photo's picture, nor written over the photo from a smaller one", async () => {
    await expect(saveDocument(text.doc, envOf(text, { picture: null }), AS)).rejects.toThrow("Image not loaded");
    const small = Object.assign(r.picture("photo", 660, 440), { downsampled: true });
    await expect(saveDocument(text.doc, envOf(text, { picture: small }), OVER)).rejects.toThrow("too large");
    expect(api.overwriteOriginal).not.toHaveBeenCalled();
    // Saved as a new file, it is the smaller picture's size, and says so.
    expect(await saveDocument(text.doc, envOf(text, { picture: small }), AS)).toMatchObject({
      route: "canvas", width: 594, height: 374, smaller: { w: 594, h: 374 },
    });
    expect(await saveDocument(text.doc, envOf(text), AS)).toMatchObject({ width: 1080, height: 680, smaller: null });
  });

  // R2's question 4: a canvas of more than about 268 million pixels draws nothing
  // (canvasLimit.js). The backdoor lowers the limit for one save.
  it("past what a canvas draws is saved as large as one draws, of the same ratio, and says how large", async () => {
    let encoded = null;
    encodeCanvas.mockImplementationOnce(async (canvas) => {
      encoded = [canvas.width, canvas.height];
      return "bytes";
    });
    hooks().setCanvasAreaLimit(200_000);
    const saved = await saveDocument(text.doc, envOf(text), AS);
    const { width, height } = saved;
    expect(saved).toMatchObject({ route: "canvas", smaller: { w: width, h: height } });
    expect(width * height).toBeLessThanOrEqual(200_000);
    expect(width * height).toBeGreaterThan(199_000);
    expect(Math.abs(width - (height * 1080) / 680)).toBeLessThanOrEqual(1);
    expect(encoded).toEqual([width, height]);
    expect(api.saveImage).toHaveBeenCalledTimes(1);
    // For the one save: the next is the photo's size.
    expect(await saveDocument(text.doc, envOf(text), AS)).toMatchObject({ width: 1080, height: 680, smaller: null });
  });

  it("longer than a canvas's edge is saved as long as one draws", async () => {
    const s1 = { w: 70_000, h: 1000 };
    const { doc, layout } = edited(s1, { nodes: [words("far")] });
    const { sid } = photoOf(doc).source;
    const sources = { [sid]: { picture: r.picture("photo", s1.w, s1.h), pixelPath: "/photos/photo.jpg", version: "as loaded" } };
    const saved = await saveDocument(doc, { layout, sources, pictures: layerDrawer(new Map()) }, AS);
    expect(saved).toMatchObject({ route: "canvas", smaller: { w: saved.width, h: saved.height } });
    expect(saved.width).toBeLessThanOrEqual(65535);
    expect(saved.width).toBeGreaterThan(65400);
    expect(Math.abs(saved.height - saved.width / 70)).toBeLessThanOrEqual(1);
  });

  // The largest any canvas was, as its sides were set (each made 300 × 150).
  const largest = () => {
    const sizes = new Map();
    let most = 0;
    for (const [name, key, v] of r.log) {
      if (key !== "width" && key !== "height") continue;
      const size = { width: 300, height: 150, ...sizes.get(name), [key]: v };
      sizes.set(name, size);
      most = Math.max(most, size.width * size.height);
    }
    return most;
  };

  // Not the output alone: a canvas past the limit draws nothing, so the photo would be lost on
  // its way, turned whole or cut at its own pixels (renderContent). There it is drawn into its
  // place in one go, and no canvas the save makes is past the limit.
  it("past what a canvas draws makes no canvas past it, of a photo turned, straightened and cut, smaller or whole", async () => {
    const entry = Object.values(geometryGroups()).flatMap((make) => make()).find(({ name }) => name === "geometry/o1/q1-a7-centre/text");
    const { width: w, height: h } = await saveDocument(entry.doc, envOf(entry), AS);
    expect(largest()).toBeGreaterThan(w * h); // the photo turned whole, at its own pixels
    for (const limit of [Math.floor(w * h * 0.5), w * h]) {
      r.log.length = 0;
      hooks().setCanvasAreaLimit(limit);
      const saved = await saveDocument(entry.doc, envOf(entry), AS);
      expect(saved.width * saved.height).toBeLessThanOrEqual(limit);
      expect(largest()).toBeLessThanOrEqual(limit);
      // The photo, drawn once, turned and straightened into the cut's place.
      const draws = r.log.filter(([, method, source]) => method === "drawImage" && source === "photo");
      expect(draws).toHaveLength(1);
      expect(r.log.filter(([, method]) => method === "setTransform").some(([, , a, b]) => Math.abs(a) > 1e-9 && Math.abs(b) > 1e-9)).toBe(true);
    }
    // Where the file fits, written over the photo all the same: it is the photo's own size.
    r.log.length = 0;
    hooks().setCanvasAreaLimit(w * h);
    expect(await saveDocument(entry.doc, envOf(entry), OVER)).toMatchObject({ route: "canvas", width: w, height: h, smaller: null });
    expect(api.overwriteOriginal).toHaveBeenCalledTimes(1);
    expect(largest()).toBeLessThanOrEqual(w * h);
  });

  // Nor the photo blurred behind the margins, which is worked on a copy a blur's reach larger
  // than the file each way: with little blur, of a file as large as a canvas draws, it would
  // be past the limit, and the margins black.
  it("past what a canvas draws makes no canvas past it for the photo blurred behind it, however little the blur", async () => {
    const entry = layerGroups().board().find(({ name }) => name === "layers/margin-blur-bg");
    const [board] = entry.doc.artboards;
    for (const blur of [0, 1, 40]) {
      const doc = { ...entry.doc, artboards: [{ ...board, fill: { ...board.fill, blur } }] };
      const { width: w, height: h } = await saveDocument(doc, envOf({ ...entry, doc }), AS);
      const limit = Math.floor(w * h * 0.5);
      r.log.length = 0;
      hooks().setCanvasAreaLimit(limit);
      const saved = await saveDocument(doc, envOf({ ...entry, doc }), AS);
      expect(saved.width * saved.height, `blur ${blur}`).toBeLessThanOrEqual(limit);
      expect(largest(), `blur ${blur}`).toBeLessThanOrEqual(limit);
      // The photo, blurred as much as it is, under the margins.
      expect(r.log.some(([, key, value]) => key === "filter" && /brightness\(0\.94\)/.test(value)), `blur ${blur}`).toBe(true);
    }
  });

  // Drawn into its place in one go, the photo is graded there, once, as large as it is drawn.
  it("past what a canvas draws grades the photo drawn into its place, once, at the size it is drawn", async () => {
    const { width: w, height: h } = await saveDocument(graded.doc, envOf(graded), AS);
    const sizes = [];
    const grade = (lut) => lut && (async (canvas) => {
      sizes.push([canvas.width, canvas.height]);
      return canvas;
    });
    r.log.length = 0;
    hooks().setCanvasAreaLimit(Math.floor(w * h * 0.5));
    const saved = await saveDocument(graded.doc, envOf(graded, { grade }), AS);
    expect(saved).toMatchObject({ route: "canvas", smaller: { w: saved.width, h: saved.height } });
    expect(r.log.filter(([, method, source]) => method === "drawImage" && source === "photo")).toHaveLength(1);
    // Of no margin: the photo is the file.
    expect(sizes).toEqual([[saved.width, saved.height]]);
  });

  it("past what a canvas draws is not written over the photo, but the photo turned and cut is, whole", async () => {
    hooks().setCanvasAreaLimit(200_000);
    await expect(saveDocument(text.doc, envOf(text), OVER)).rejects.toThrow("too large");
    expect(api.overwriteOriginal).not.toHaveBeenCalled();
    expect(encodeCanvas).not.toHaveBeenCalled();
    // The main process's: of the file, at its own size.
    hooks().setCanvasAreaLimit(200_000);
    expect(await saveDocument(bare.doc, envOf(bare), AS)).toMatchObject({ route: "sharp", width: 840, height: 640, smaller: null });
    hooks().setCanvasAreaLimit(200_000);
    expect(await saveDocument(bare.doc, envOf(bare), OVER)).toMatchObject({ route: "sharp", smaller: null });
    expect(api.overwriteOriginal).toHaveBeenCalledTimes(1);
    expect(encodeCanvas).not.toHaveBeenCalled();
  });

  it("with a LUT is not drawn by a build that has none, nor saved by the main process", async () => {
    await expect(saveDocument(graded.doc, envOf(graded, { capabilities: { lut: false } }), AS)).rejects.toThrow(/no-executor/);
    expect(api.processAndSave).not.toHaveBeenCalled();
    expect(await saveDocument(graded.doc, envOf(graded), AS)).toMatchObject({ route: "canvas" });
  });
});

// The e2e backdoor's Save As logs each step of the save it makes: one that hangs says where.
// U2: the artboard's export scale. A width or a long edge past the photo's own size is that
// size (layout.js effectiveScale); one short of it is not written over the photo.
describe("a document saved at a size in px", () => {
  const withScale = (entry, scale) => ({ ...entry, doc: { ...entry.doc, artboards: [{ ...entry.doc.artboards[0], export: { scale } }] } });

  it("smaller than the photo's own is not written over it, by the main process nor on a canvas", async () => {
    for (const entry of [bare, text]) {
      const small = withScale(entry, { mode: "long-edge", px: 400 });
      const refused = await saveDocument(small.doc, envOf(small), OVER).catch((err) => err);
      expect(refused).toBeInstanceOf(OverwriteRefused);
      expect(refused.reason).toBe("size");
    }
    expect(api.overwriteOriginal).not.toHaveBeenCalled();
    expect(api.processAndSave).not.toHaveBeenCalled();
    expect(api.saveImage).not.toHaveBeenCalled();
    // Saved as a new file, it is that size, and nothing is said of it.
    const small = withScale(text, { mode: "long-edge", px: 400 });
    const saved = await saveDocument(small.doc, envOf(small), AS);
    expect(saved).toMatchObject({ route: "canvas", smaller: null });
    expect(Math.max(saved.width, saved.height)).toBe(400);
  });

  it("at or past the photo's own size is written over it as the photo's own, by the main process", async () => {
    for (const px of [840, 100000]) {
      const large = withScale(bare, { mode: "long-edge", px });
      expect(await saveDocument(large.doc, envOf(large), OVER)).toMatchObject({ route: "sharp" });
    }
    const transform = { quarterTurns: 0, freeAngle: 0, flipX: false, flipY: false, crop: CROP, lattice: LATTICE };
    expect(api.overwriteOriginal.mock.calls).toEqual([["1", { transform, quality: 92 }], ["1", { transform, quality: 92 }]]);
    // Saved as a new file too: the editor has the photo's own pixels, so held to them is the file.
    for (const scale of [{ mode: "long-edge", px: 840 }, { mode: "long-edge", px: 100000 }, { mode: "width", px: 840 }]) {
      const large = withScale(bare, scale);
      expect(await saveDocument(large.doc, envOf(large), AS), JSON.stringify(scale)).toMatchObject({ route: "sharp", width: 840, height: 640, smaller: null });
    }
    expect(api.processAndSave).toHaveBeenCalledTimes(3);
  });

  // The review's truth-1: a smaller picture of the photo (where the whole of it could not be
  // decoded) is planned at its own pixels. At the photo's own size the file is smaller than
  // the photo, and says so; at a size in px short of the photo's, it is that size.
  it("of a smaller picture of the photo says it is smaller only where it is", async () => {
    const s1 = { w: 3000, h: 2000 };
    const picture = Object.assign(r.picture("photo", 2200, 1467), { downsampled: true });
    const at = (scale) => {
      const { doc, layout } = edited(s1, { nodes: [words("t")], scale });
      const sources = { [photoOf(doc).source.sid]: { picture, pixelPath: "/photos/photo.jpg", version: "as loaded" } };
      return saveDocument(doc, { layout, sources, pictures: layerDrawer(new Map()), grade: () => null }, AS);
    };
    expect(await at({ mode: "long-edge", px: 2048 })).toMatchObject({ route: "canvas", width: 2048, height: 1365, smaller: null });
    for (const scale of [null, { mode: "long-edge", px: 4096 }]) {
      expect(await at(scale)).toMatchObject({ route: "canvas", width: 2200, height: 1467, smaller: { w: 2200, h: 1467 } });
    }
  });

  // A width or a long edge as large as that smaller picture or larger is held to its size,
  // which the header says: drawn from it, as nothing but the photo turned and cut too, and
  // said to be smaller. The main process cut the whole file, 3000 × 2000 of 2200 asked here
  // (16000 px of a larger photo). Original is still the main process's, of the whole file;
  // Overwrite is the photo at its own size, whatever size was asked.
  it("held to a smaller picture of the photo is that picture's size, not the file's", async () => {
    const s1 = { w: 3000, h: 2000 };
    const picture = Object.assign(r.picture("photo", 2200, 1467), { downsampled: true });
    const at = (scale, target = AS) => {
      const { doc, layout } = edited(s1);
      const sized = scale ? withScale({ doc }, scale).doc : doc;
      const sources = { [photoOf(doc).source.sid]: { picture, pixelPath: "/photos/photo.jpg", version: "as loaded" } };
      return saveDocument(sized, { layout, sources, pictures: layerDrawer(new Map()), grade: () => null }, target);
    };
    // A width, which only an agent's document has, as a long edge.
    for (const scale of [{ mode: "long-edge", px: 2200 }, { mode: "width", px: 2200 }, { mode: "long-edge", px: 4096 }]) {
      expect(await at(scale), JSON.stringify(scale)).toMatchObject({ route: "canvas", width: 2200, height: 1467, smaller: { w: 2200, h: 1467 } });
    }
    expect(await at({ mode: "long-edge", px: 2199 })).toMatchObject({ route: "canvas", width: 2199, height: 1466, smaller: null });
    expect(api.processAndSave).not.toHaveBeenCalled();
    expect(await at(null)).toMatchObject({ route: "sharp" });
    expect(api.processAndSave).toHaveBeenCalledTimes(1);
    expect(await at({ mode: "long-edge", px: 2200 }, OVER)).toMatchObject({ route: "sharp" });
    expect(api.overwriteOriginal).toHaveBeenCalledTimes(1);
    // A file that was saved, written over from its photo, is of the size asked for.
    const post = { savePath: "/out/post.jpg", overwrite: { id: "1", from: { version: "of its own" } } };
    expect(await at({ mode: "long-edge", px: 2200 }, post)).toMatchObject({ route: "canvas", width: 2200, height: 1467 });
  });
});

// The photo's own file is written over with its own pixels alone. A file that was saved is not
// it (saveRecipe.test.js).
describe("an edit on a picture that was made of the photo", () => {
  const onRepaint = (entry) => ({
    ...entry,
    doc: takeSource(entry.doc, { sid: "s2", source: { assetId: 9, path: "/photos/repaint.png", s1Aspect: entry.s1.w / entry.s1.h }, via: "repaint", at: "2026-12-23T09:00:00.000Z" }),
  });

  it.each([["the main process could cut", bare], ["is drawn on a canvas", text]])("that %s is not written over the photo", async (_, entry) => {
    const made = onRepaint(entry);
    for (const restore of [false, true]) {
      const over = { savePath: "/photos/photo.jpg", overwrite: { id: "1", restore }, tooLargeLabel: "too large" };
      await expect(saveDocument(made.doc, envOf(made), over)).rejects.toMatchObject({ reason: "version" });
      expect(await saveDocument(entry.doc, envOf(entry), over)).toMatchObject({ assetId: "photo" }); // the photo's own is
    }
    expect(api.overwriteOriginal).toHaveBeenCalledTimes(2);
  });

  it("is a new file, of its pixels", async () => {
    const made = onRepaint(bare);
    expect(await saveDocument(made.doc, envOf(made), { ...AS, metadataPath: "/photos/original.jpg" })).toMatchObject({ route: "sharp" });
    expect(api.processAndSave.mock.calls[0][0]).toMatchObject({ sourcePath: "/photos/photo.jpg", metadataPath: "/photos/original.jpg" });
  });
});

// A new version of the photo, which the edit would go on from.
describe("a new file that is to be as large as the photo", () => {
  const WHOLE = { ...AS, tooLargeLabel: "not smaller" };

  it("is not written where it would be smaller, and is where the main process cuts it whole", async () => {
    const picture = Object.assign(r.picture("photo", text.s1.w, text.s1.h), { downsampled: true });
    await expect(saveDocument(text.doc, envOf(text, { picture }), WHOLE)).rejects.toThrow("not smaller");
    hooks().setCanvasAreaLimit(1000);
    await expect(saveDocument(text.doc, envOf(text), WHOLE)).rejects.toThrow("not smaller");
    expect(api.saveImage).not.toHaveBeenCalled();
    expect(await saveDocument(text.doc, envOf(text), WHOLE)).toMatchObject({ route: "canvas", smaller: null });
    expect(await saveDocument(bare.doc, envOf(bare, { picture }), WHOLE)).toMatchObject({ route: "sharp" });
  });

  // Nothing is too large then, and a smaller edit would not be written there either.
  it("says that it can't be written there, where that is why the main process did not", async () => {
    const picture = Object.assign(r.picture("photo", bare.s1.w, bare.s1.h), { downsampled: true });
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const [said, expected] of [["EROFS: read-only file system, open '/out/x.tmp'", /EROFS/], ["Input file has corrupt header", "not smaller"]]) {
      api.processAndSave.mockRejectedValueOnce(new Error(`Error invoking remote method 'workspace:process-and-save': Error: ${said}`));
      await expect(saveDocument(bare.doc, envOf(bare, { picture }), WHOLE), said).rejects.toThrow(expected);
    }
  });
});

describe("the steps of a save", () => {
  it("are said of the next save, the cut among them, and of no other", async () => {
    const steps = [];
    hooks().traceNextSave((step) => steps.push(step.replace(/ \+\d+ms$/, "")));
    await saveDocument(text.doc, envOf(text), AS);
    expect(steps).toEqual(["start", "fonts loaded", "decoded", "cut", "composed", "encoded", "written"]);
    await saveDocument(bare.doc, envOf(bare), AS);
    expect(steps).toHaveLength(7);
    hooks().traceNextSave((step) => steps.push(step.replace(/ \+\d+ms$/, "")));
    await saveDocument(bare.doc, envOf(bare), AS);
    expect(steps.slice(7)).toEqual(["start", "handed to the main process", "written"]);
  });
});

describe("the catalog's record of the file", () => {
  it("is a nice-to-have for the editor, which has saved the file all the same", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    api.quickRegister.mockRejectedValueOnce(new Error("no catalog"));
    expect(await saveDocument(bare.doc, envOf(bare), AS)).toMatchObject({ assetId: null, asset: null, route: "sharp" });
    expect(warn.mock.calls[0][0]).toBe("[saveImage] quickRegister skipped:");
  });

  it("goes to the library the photo is of, which is told", async () => {
    await saveDocument(bare.doc, envOf(bare), { ...AS, catalogPath: "/one.afcatalog" });
    expect(api.quickRegister.mock.calls.at(-1).slice(2)).toEqual([{ catalogPath: "/one.afcatalog" }]);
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

// ── The editor's edits, drawn ────────────────────────────────────────────────

// A photo's edit as the editor makes it (doc/editHistory.js): its document and the layout
// the preview has of it. `parts` as having takes them, `nodes` as put does (doc/testing/edit.js).
function edited(s1, { parts = {}, nodes = [], feather = null, scale = null } = {}) {
  const history = opened({ s1, source: null, env: null });
  if (nodes.length) put(history, nodes); // which takes no crop past the photo, as some of `parts` are
  history.record(having(parts));
  if (feather != null) history.setFeather(feather);
  if (scale) history.command((doc) => setExportScale(doc, scale));
  return { doc: history.live.doc, layout: history.layoutOf(history.live.doc) };
}
// What is put on a photo that is not turned, in its middle.
const words = (id, more) => newText({ text: id, anchor: { u: 0.5, v: 0.5 }, ...more }, { id });
const NO_MARGINS = { top: 0, right: 0, bottom: 0, left: 0 };
const WHITE = { kind: "solid", color: "#ffffff" };

// The whole save, on canvases with real pixels: where a red layer over
// everything shows on a blue photo, the red is the mask.
describe("a layer behind part of the photo", () => {
  const S1 = { width: 90, height: 60 };
  // Four depths, one to a quarter of the photo, and the red (of 255) each
  // leaves of a layer at 0.5 whose ramp goes from 0.25 to 0.75.
  const DEPTHS = [10, 100, 160, 250];
  const RED = [255, 183, 63, 0];
  const quarter = (u, v) => (v < 0.5 ? 0 : 2) + (u < 0.5 ? 0 : 1);

  const canvases = [];
  let file = null;

  function blue() {
    const photo = new SoftCanvas(S1.width, S1.height);
    const ctx = photo.getContext("2d");
    ctx.fillStyle = "#0000ff";
    ctx.fillRect(0, 0, S1.width, S1.height);
    return photo;
  }

  // Not the photo's shape, as the model's is not.
  function field() {
    const [fw, fh] = [52, 40];
    const canvas = new SoftCanvas(fw, fh);
    for (let i = 0; i < fw * fh; i += 1) {
      const depth = DEPTHS[quarter((i % fw + 0.5) / fw, (Math.floor(i / fw) + 0.5) / fh)];
      canvas.pixels.set([depth, depth, depth, 255], i * 4);
    }
    return { canvas, fw, fh };
  }

  const paint = vi.fn((ctx, width, height) => {
    ctx.fillStyle = "#ff0000";
    ctx.fillRect(0, 0, width, height);
  });

  const WHOLE = { x: 0, y: 0, width: 1, height: 1 };
  const picture = (id, more) => newPicture({ src: "/s.png", natural: { w: 9, h: 6 } }, { anchor: { u: 0.5, v: 0.5 }, ...more }, { id });
  const BEHIND = picture("behind", { occlusion: 0.5 });
  const save = ({
    quarterTurns = 0, flipX = false, flipY = false, freeAngle = 0, normalizedCrop = null, pad = null, lut = null,
    nodes = [BEHIND], depth = field(), pictures = { drawLayersToCtx: paint }, layout: laidOut = (layout) => layout, target = {},
  } = {}) => {
    const parts = {
      geometry: geometryFromLegacy({ quarterTurns, flipX, flipY, freeAngle, normalizedCrop }), lut, pad: pad ?? NO_MARGINS, fill: WHITE,
    };
    const { doc, layout } = edited({ w: S1.width, h: S1.height }, { parts, nodes, feather: 0.5 });
    const { sid } = photoOf(doc).source;
    return saveDocument(doc, {
      layout: laidOut(layout),
      sources: { [sid]: { picture: blue(), pixelPath: "/photos/photo.jpg", version: null } },
      depth: { [sid]: depth },
      pictures,
      grade: (given) => given && (async (canvas) => {
        const graded = new SoftCanvas(canvas.width, canvas.height);
        graded.pixels.set(canvas.pixels);
        return graded;
      }),
    }, { savePath: "/out/photo_edited.png", ...target });
  };

  beforeEach(() => {
    canvases.length = 0;
    paint.mockClear();
    encodeCanvas.mockImplementation(async (canvas) => {
      file = new SoftCanvas(canvas.width, canvas.height);
      file.pixels.set(canvas.pixels);
      return new Uint8Array();
    });
    vi.stubGlobal("document", {
      createElement: () => {
        const canvas = new SoftCanvas();
        canvases.push(canvas);
        return canvas;
      },
    });
  });
  afterEach(() => encodeCanvas.mockImplementation(async () => "bytes"));

  // Every px of the file against the photo point under its middle; blends where
  // two quarters or two edges meet are left out. How many of each were looked at.
  function check(state, contentRect, label) {
    const seen = [0, 0, 0, 0];
    let margins = 0;
    for (let y = 0; y < file.height; y += 1) {
      for (let x = 0; x < file.width; x += 1) {
        const [inX, inY] = [x + 0.5 - contentRect.x, y + 0.5 - contentRect.y];
        const edge = Math.min(inX, contentRect.width - inX, inY, contentRect.height - inY);
        const [red, green, blueness] = file.at(x, y);
        if (edge < -1) {
          if (red !== 255 || green || blueness) throw new Error(`${label}: ${file.at(x, y)} in the margin at ${x},${y}`);
          margins += 1;
        }
        if (edge < 1) continue;
        const [u, v] = photoPoint(inX, inY, state);
        if (Math.min(u, v, 1 - u, 1 - v) < 0.04 || Math.abs(u - 0.5) < 0.04 || Math.abs(v - 0.5) < 0.04) continue;
        const q = quarter(u, v);
        if (Math.abs(red - RED[q]) > 2) throw new Error(`${label}: ${red} at ${x},${y}, not ${RED[q]}`);
        if (Math.abs(red + blueness - 255) > 2) throw new Error(`${label}: ${file.at(x, y)} at ${x},${y}, not the photo under it`);
        seen[q] += 1;
      }
    }
    return { seen, margins };
  }

  // Half the turns a test, each well within a test's time.
  const MARGINS = [["no margins", null], ["margins", { top: 0.1, right: 0.04, bottom: 0.31, left: 0.13 }]];
  for (const [name, pad] of MARGINS) {
    for (const turns of [[0, 1], [2, 3]]) {
      it(`goes behind the photo's own near parts however it is turned, mirrored, straightened and cut: ${name}, turned ${turns.join(" and ")}`, async () => {
        let cases = 0;
        for (const quarterTurns of turns) {
          for (const [flipX, flipY] of [[false, false], [true, false], [false, true], [true, true]]) {
            for (const freeAngle of [0, 14]) {
              for (const normalizedCrop of [null, { x: 0.3, y: 0.2, width: 0.5, height: 0.6 }]) {
                const geometry = { quarterTurns, flipX, flipY, freeAngle, normalizedCrop };
                await save({ ...geometry, pad });
                const [w, h] = quarterTurns % 2 ? [S1.height, S1.width] : [S1.width, S1.height];
                const crop = normalizedCrop || WHOLE;
                const content = { width: w * crop.width, height: h * crop.height };
                const short = Math.min(content.width, content.height);
                const contentRect = { x: (pad?.left ?? 0) * short, y: (pad?.top ?? 0) * short, ...content };
                const label = JSON.stringify({ ...geometry, pad });
                const { seen, margins } = check({ ...geometry, s1: { w: S1.width, h: S1.height }, normalizedCrop: crop }, contentRect, label);
                if (seen.some((n) => n < 20)) throw new Error(`${label}: too few px to tell, ${seen}`);
                expect(margins > 100).toBe(!!pad);
                cases += 1;
              }
            }
          }
        }
        expect(cases).toBe(2 * 4 * 2 * 2);
      });
    }
  }

  it("is drawn the same on a photo with a LUT", async () => {
    await save({ quarterTurns: 1, lut: { id: "L", name: "Look", strength: 1 } });
    const { seen } = check({ quarterTurns: 1, s1: { w: 90, h: 60 }, normalizedCrop: WHOLE }, { x: 0, y: 0, width: 60, height: 90 }, "LUT");
    expect(Math.min(...seen)).toBeGreaterThan(100);
  });

  it("is drawn the same over the photo itself, and no other file is written", async () => {
    const target = { savePath: "/photos/photo.jpg", overwrite: { id: "1", restore: false }, tooLargeLabel: "too large" };
    expect(await save({ quarterTurns: 1, target })).toMatchObject({ assetId: "photo" });
    const { seen } = check({ quarterTurns: 1, s1: { w: 90, h: 60 }, normalizedCrop: WHOLE }, { x: 0, y: 0, width: 60, height: 90 }, "overwrite");
    expect(Math.min(...seen)).toBeGreaterThan(100);
    expect(api.overwriteOriginal.mock.calls).toEqual([["1", { bytes: new Uint8Array(), quality: 92 }]]);
    expect(api.saveImage).not.toHaveBeenCalled();
    expect(api.quickRegister).not.toHaveBeenCalled();
  });

  it("takes one canvas of the output's size, and gives it back", async () => {
    await save({ nodes: [words("a"), words("b", { occlusion: 1 }), words("c", { occlusion: null })] });
    expect(canvases.length).toBe(1); // the photo's cut: nothing here goes behind anything
    canvases.length = 0;
    await save({ nodes: [words("a"), words("b", { occlusion: 0.5 }), words("c", { occlusion: 0.5 }), words("d", { occlusion: 0.2 })] });
    // And one a layer that does, an occlusion a position.
    expect(canvases.length).toBe(1 + 3 + 2);
    expect(canvases.filter((canvas) => canvas.width === S1.width)).toEqual([]);
  });

  // The editor writes no occlusion for what is in front; a document may say it by a depth of 1.
  it("goes behind nothing at a depth of 1, over one that does", async () => {
    await save({ nodes: [BEHIND, picture("front", { occlusion: { mask: "depth", invert: false, z: 1 } })] });
    expect([[10, 10], [80, 10], [10, 50], [80, 50]].map((at) => file.at(...at))).toEqual(Array(4).fill([255, 0, 0, 255]));
    expect(canvases.length).toBe(1 + 1 + 1); // the photo's cut, the one behind's and its occlusion
  });

  // A layer too large to draw (layerCut.js) throws where it is drawn: nothing is written,
  // and the canvases the save took, the one the layer behind is drawn on too, are given
  // back then, not when they are collected.
  it("gives its canvases back where a layer cannot be drawn", async () => {
    const tooLarge = vi.fn(() => {
      throw new LayerTooLarge({ width: 70000, height: 600 });
    });
    await expect(save({ pictures: { drawLayersToCtx: tooLarge } })).rejects.toBeInstanceOf(LayerTooLarge);
    expect(tooLarge).toHaveBeenCalledTimes(1);
    expect(encodeCanvas).not.toHaveBeenCalled();
    expect(canvases.length).toBe(2); // the photo's cut, and the one the layer is drawn on alone
    expect(canvases.map(({ width }) => width)).toEqual([0, 0]);
  });

  it("is drawn once the pictures of what is drawn are there", async () => {
    let there;
    const loadLayerPictures = vi.fn(() => new Promise((resolve) => { there = resolve; }));
    const saving = save({ nodes: [picture("s")], pictures: { drawLayersToCtx: paint, loadLayerPictures } });
    await new Promise((resolve) => { setTimeout(resolve); });
    expect(loadLayerPictures.mock.calls.map(([layers]) => layers.map(({ id }) => id))).toEqual([["s"]]);
    expect(canvases).toEqual([]);
    there();
    await saving;
    expect(paint.mock.calls.map(([, , , [{ id }]]) => id)).toEqual(["s"]);
    expect(file.at(80, 50)).toEqual([255, 0, 0, 255]);
  });

  // The preview's margins are the layout's (doc/layout.js), worked out on a photo of no
  // pixels of its own. Worked out again on the file's, a ratio's came out otherwise: on a
  // 16:9 canvas of a 15519 × 8736 crop by 5.8 px. So the file has them.
  it("has the margins of the layout it is given, in the content's short edges", async () => {
    const pad = { top: 0.25, right: 0.1, bottom: 0.5, left: 0.4 };
    await save({ nodes: [], depth: null, pad: { top: 0.1, right: 0, bottom: 0, left: 0 }, layout: (layout) => ({ ...layout, pad }) });
    // The photo's short edge is 60 px.
    expect([file.width, file.height]).toEqual([90 + 0.5 * 60, 60 + 0.75 * 60]);
    // The photo begins 24 px in and 15 down.
    expect(file.at(25, 16)).toEqual([0, 0, 255, 255]);
    expect(file.at(22, 16)).toEqual([255, 255, 255, 255]);
    expect(file.at(25, 13)).toEqual([255, 255, 255, 255]);
  });

  it("is drawn whole on a photo without a depth field", async () => {
    await save({ depth: null });
    expect(file.at(80, 50)).toEqual([255, 0, 0, 255]);
    await save();
    expect(file.at(80, 50)).toEqual([0, 0, 255, 255]);
  });
});

// Past what a canvas draws at the photo's own pixels, the photo is drawn into its place in
// one go (executors/canvas2d.js) instead of turned, cut and graded first (renderContent). On
// canvases with real pixels: the file is the same either way, the photo where it was, the
// same way round, graded, and the margins around it.
describe("a photo drawn into its place in one go", () => {
  const S1 = { w: 90, h: 60 };
  const PAD = { top: 0.1, right: 0.04, bottom: 0.31, left: 0.13 };
  const CROP = { x: 0.3, y: 0.2, width: 0.5, height: 0.6 };
  let file = null;
  let graded = [];
  // The largest canvas made, as large as it was before it was given back.
  let largest = 0;
  class Measured extends SoftCanvas {
    resize(size) {
      super.resize(size);
      largest = Math.max(largest, this.width * this.height);
    }
  }

  beforeEach(() => {
    graded = [];
    encodeCanvas.mockImplementation(async (canvas) => {
      file = new SoftCanvas(canvas.width, canvas.height);
      file.pixels.set(canvas.pixels);
      return new Uint8Array();
    });
    vi.stubGlobal("document", { createElement: () => new Measured() });
  });
  afterEach(() => encodeCanvas.mockImplementation(async () => "bytes"));

  // A ramp each way, red across and green down: a pixel moved, mirrored or turned shows.
  function ramps() {
    const photo = new SoftCanvas(S1.w, S1.h);
    for (let i = 0; i < S1.w * S1.h; i += 1) {
      const [x, y] = [i % S1.w, Math.floor(i / S1.w)];
      photo.pixels.set([Math.round((x / (S1.w - 1)) * 255), Math.round((y / (S1.h - 1)) * 255), 100, 255], i * 4);
    }
    return photo;
  }

  // The LUT, the colours turned over.
  const invert = async (canvas) => {
    graded.push([canvas.width, canvas.height]);
    const out = new SoftCanvas(canvas.width, canvas.height);
    out.pixels.set(canvas.pixels.map((v, i) => (i % 4 === 3 ? v : 255 - v)));
    return out;
  };

  // The file, and the largest canvas the save made.
  async function save({ quarterTurns = 0, flipX = false, flipY = false, freeAngle = 0, lut = null }, limit = null) {
    const parts = { geometry: geometryFromLegacy({ quarterTurns, flipX, flipY, freeAngle, normalizedCrop: CROP }), lut, pad: PAD, fill: WHITE };
    const { doc, layout } = edited(S1, { parts });
    const { sid } = photoOf(doc).source;
    largest = 0;
    file = null;
    if (limit) hooks().setCanvasAreaLimit(limit);
    await saveDocument(doc, {
      layout,
      sources: { [sid]: { picture: ramps(), pixelPath: "/photos/photo.jpg", version: null } },
      pictures: { drawLayersToCtx: () => {} },
      grade: (given) => given && invert,
    }, AS);
    return { file, largest };
  }

  const GEOMETRIES = [
    { quarterTurns: 1 }, { quarterTurns: 2, flipX: true }, { quarterTurns: 3, flipY: true }, { flipX: true },
    { quarterTurns: 1, freeAngle: 9 }, { freeAngle: -6, flipY: true }, { quarterTurns: 3, lut: { id: "L", name: "Look", strength: 1 } },
  ];

  it("is the file the photo turned, cut and graded first makes, however it is turned, mirrored, straightened and graded", async () => {
    for (const geometry of GEOMETRIES) {
      const label = JSON.stringify(geometry);
      const cut = await save(geometry);
      const cutGrades = graded.splice(0);
      // As large as the file, smaller than the photo turned whole.
      const limit = cut.file.width * cut.file.height;
      expect(cut.largest, label).toBeGreaterThan(limit);
      const direct = await save(geometry, limit);
      expect(direct.largest, label).toBeLessThanOrEqual(limit);
      expect([direct.file.width, direct.file.height], label).toEqual([cut.file.width, cut.file.height]);
      expect(graded, label).toEqual(cutGrades);
      // Not a level apart anywhere: the margins, the photo's edges, and every pixel of it.
      const apart = cut.file.pixels.filter((v, i) => Math.abs(v - direct.file.pixels[i]) > 1).length;
      expect(apart, label).toBe(0);
    }
  });
});

// The crop panel's buttons, then the whole save: the photo's red mark in the file, and
// where the layers that were put on it are drawn.
describe("layers on a photo that is turned", () => {
  const S1 = { w: 120, h: 80 };
  const MARK = { u: 0.3, v: 0.45 };
  const BUTTONS = {
    R: (from) => turnGeometry(from, 1), L: (from) => turnGeometry(from, -1), H: (from) => mirrorGeometry(from, "h"), V: (from) => mirrorGeometry(from, "v"),
  };

  beforeEach(() => {
    encodeCanvas.mockImplementation(async () => new Uint8Array());
    vi.stubGlobal("document", { createElement: () => new SoftCanvas() });
  });
  afterEach(() => encodeCanvas.mockImplementation(async () => "bytes"));

  function photoWithMark() {
    const photo = new SoftCanvas(S1.w, S1.h);
    const ctx = photo.getContext("2d");
    ctx.fillStyle = "#0000ff";
    ctx.fillRect(0, 0, S1.w, S1.h);
    ctx.fillStyle = "#ff0000";
    ctx.fillRect(MARK.u * S1.w - 3, MARK.v * S1.h - 3, 6, 6);
    return photo;
  }

  function middleOfRed(canvas) {
    let [n, sumX, sumY] = [0, 0, 0];
    for (let y = 0; y < canvas.height; y += 1) {
      for (let x = 0; x < canvas.width; x += 1) {
        const [red, green] = canvas.at(x, y);
        if (red < 8 || green > 0) continue;
        n += red;
        sumX += red * (x + 0.5);
        sumY += red * (y + 0.5);
      }
    }
    return [sumX / n, sumY / n];
  }

  // How far from the mark each layer is, and how large and which way up, in px of the file.
  async function save(history) {
    let mark = null;
    const drawn = [];
    const { doc } = history.live;
    const { sid } = photoOf(doc).source;
    await saveDocument(doc, {
      layout: history.layoutOf(doc),
      sources: { [sid]: { picture: photoWithMark(), pixelPath: "/photos/photo.jpg", version: null } },
      pictures: {
        drawLayersToCtx(ctx, width, height, [{ x, y, rotation, scale, fontSize }]) {
          mark ??= middleOfRed(ctx.canvas);
          drawn.push({
            off: Math.hypot(x * width - mark[0], y * height - mark[1]), rotation, size: (scale ?? fontSize / 1920) * width,
          });
        },
      },
    }, { savePath: "/out/photo_edited.png" });
    return drawn;
  }

  const cases = [
    ["whole", { cx: 0.5, cy: 0.5, w: 1, h: 1 }, 0, null],
    ["cropped, with margins", { cx: 0.35, cy: 0.5, w: 0.5, h: 0.6 }, 0, { pad: { top: 0.1, right: 0.05, bottom: 0.3, left: 0.125 } }],
    ["straightened", { cx: 0.4, cy: 0.5, w: 0.5, h: 0.5 }, 12, null],
  ].flatMap(([name, crop, angle, margins]) => ["R", "LV", "RHR", "HVRL"].map((keys) => [name, keys, { crop, angle, margins }]));

  it.each(cases)("%s, by %s: are on the same of it, upright and as large", async (_name, keys, { crop, angle, margins }) => {
    const history = opened({ s1: S1, source: null, env: null });
    history.record(having({ geometry: { crop, angle }, ...margins }));
    put(history, [
      words("A", { fontSize: 80, anchor: MARK, rotation: 20 }),
      newPicture({ src: "/s.png", natural: { w: 9, h: 6 } }, { scale: 0.2, anchor: MARK, rotation: 20 }, { id: "s" }),
    ]);
    const before = await save(history);
    for (const key of keys) {
      const { geometry } = photoOf(history.live.doc);
      const to = turnEdit({ geometry, zoom: 1 }, BUTTONS[key](geometry), { width: S1.w, height: S1.h }, { width: 900, height: 700 });
      history.recordGeometry(to.geometry, { zoom: to.zoom });
    }
    const after = await save(history);
    expect([before.length, after.length]).toEqual([2, 2]);
    after.forEach((layer, i) => {
      // Straightened, the cut is off by its rounding, turned or not.
      expect(layer.off).toBeLessThan(angle ? 0.5 : 0.01);
      expect(layer.rotation).toBe(20);
      expect(layer.size).toBeCloseTo(before[i].size, 9);
    });
  });
});

// The margins of a ratio, as the preview lays them out (doc/layout.js) and as the file
// would have them worked out on its own pixels: on a 16:9 canvas of a crop 15519 × 8736,
// none, and 5.8 px a side. The file is the preview's.
describe("a canvas ratio on a big photo", () => {
  const S1 = { w: 15519, h: 8736 };
  let written;
  beforeEach(() => {
    const ctx = new Proxy({}, { get: (target, key) => target[key] ?? (() => ({})), set: (target, key, value) => { target[key] = value; return true; } });
    // Canvases of no pixels: only what size each is.
    vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) });
    encodeCanvas.mockImplementation(async ({ width, height }) => {
      written = [width, height];
      return new Uint8Array();
    });
  });
  afterEach(() => encodeCanvas.mockImplementation(async () => "bytes"));

  it("has the margins the preview is laid out with", async () => {
    const doc = photoDoc({ s1: S1, size: { aspect: "16:9" }, artboard: { fill: { kind: "solid", color: "#ffffff" } } });
    const layout = resolveArtboard(doc, frameEnvOf(EXIF["Canon R5"]));
    expect(layout.pad).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
    const { sid } = photoOf(doc).source;
    const sources = { [sid]: { picture: { width: S1.w, height: S1.h }, pixelPath: "/photos/photo.jpg", version: null } };
    await saveDocument(doc, { layout, sources, pictures: { drawLayersToCtx: () => {} } }, { savePath: "/out/photo_edited.png" });
    expect(written).toEqual([S1.w, S1.h]);
  });
});

// ── A background of the photo's colours ──────────────────────────────────────

describe("a background of the photo's colours", () => {
  const palette = { top: "#112233", bottom: "#ddaa44" };
  const plain = layerGroups().board().find(({ name }) => name === "layers/margin-palette-bg");
  const underLut = marginGroups()["margins/more"]().find(({ name }) => name === "margins/crop-lut-scrim");
  const coloursDrawn = () => r.log.filter(([, method]) => method === "addColorStop").map(([, , , colour]) => colour);
  const samplesRead = () => r.log.filter(([, method, , , w, h]) => method === "getImageData" && w === 280 && h === 280).length;

  it.each([["without a LUT", plain], ["under one", underLut]])("%s is in the colours given, the stage's, and sampled from the photo where there are none", async (_, entry) => {
    for (const target of [AS, OVER]) {
      r.log.length = 0;
      await saveDocument(entry.doc, envOf(entry, { palette }), target);
      expect(coloursDrawn().slice(0, 2)).toEqual(["rgba(17,34,51,1)", "rgba(221,170,68,1)"]);
      expect(samplesRead()).toBe(0);
    }
    r.log.length = 0;
    await saveDocument(entry.doc, envOf(entry, { palette: null }), AS);
    expect(samplesRead()).toBe(1);
  });

  // Split's stage samples what it cut and graded, at any LUT, and has the window's colours
  // without one.
  it("of slices is in the colours Split's stage has it in: those given without a LUT, sampled under one", async () => {
    for (const [entry, samples] of [[plain, 0], [underLut, 1]]) {
      r.log.length = 0;
      const env = envOf(entry, { palette });
      await saveDocument(setSliceCount(entry.doc, 2, env.layout), env, { slices: { savePaths: ["/out/1.png", "/out/2.png"] } });
      expect(samplesRead()).toBe(samples);
    }
  });
});

// ── The artboard's slices (R3) ───────────────────────────────────────────────

describe("the artboard's slices", () => {
  const PATHS = (n, ext = "png") => Array.from({ length: n }, (_, i) => `/out/photo_split_${i + 1}.${ext}`);
  // The main process (saveFile.js cutSlices): its own cut of the file, `size` where it is
  // held to one, else the file's own (840 × 640, `bare`'s), each panel's window in it.
  const FILE = { w: 840, h: 640 };
  const cutByMain = async ({ savePaths, region, count, size }) => {
    const cut = size ?? FILE;
    const windows = windowsOf(boxToPx(region, cut.w, cut.h), count);
    return { size: cut, panels: windows.map((window, index) => ({ path: savePaths[index], width: window.width, height: window.height, index, window })) };
  };
  let encodes;
  beforeEach(() => {
    api.processAndSavePanels.mockImplementation(cutByMain);
    encodes = [];
    encodeCanvas.mockImplementation(async (canvas, mime, quality, rect) => {
      encodes.push({ canvas, size: [canvas.width, canvas.height], mime, quality, rect });
      return "bytes";
    });
  });
  afterEach(() => encodeCanvas.mockImplementation(async () => "bytes"));

  // So many panels of a corpus entry's document, and what the editor gives saveDocument of it.
  const slicedOf = (entry, count, more = {}) => {
    const env = envOf(entry, more);
    return { doc: setSliceCount(entry.doc, count, env.layout), env };
  };
  const filesOf = (paths, windows) => paths.map((path, index) => ({
    path, width: windows[index].width, height: windows[index].height, index, assetId: "saved", asset: { asset_id: "saved" },
  }));

  it("of the photo turned and cut are cut by the main process out of its own file, held to the plan's whole pixels", async () => {
    const { doc, env } = slicedOf(bare, 3);
    const { region, count } = resolveSlices(doc, env.layout);
    const savePaths = PATHS(3);
    const progress = vi.fn();
    const saved = await saveDocument(doc, env, { slices: { savePaths, onProgress: progress }, originPath: "/photos/photo.cr3", metadataPath: "/photos/photo.cr3" });
    expect(count).toBe(3);
    expect(api.processAndSavePanels.mock.calls).toEqual([[{
      sourcePath: "/photos/photo.jpg", savePaths, quarterTurns: 0, freeAngle: 0, flipX: false, flipY: false, crop: CROP, lattice: LATTICE,
      region, count: 3, size: { w: 840, h: 640 }, quality: 92, metadataPath: "/photos/photo.cr3",
    }]]);
    const windows = sliceWindows(region, 3, { w: 840, h: 640 });
    expect(windows.map(({ width }) => width)).toEqual([280, 280, 280]);
    expect(saved).toEqual({ files: filesOf(savePaths, windows), route: "sharp", windows, board: { w: 840, h: 640 }, smaller: null, encode: { format: "png", quality: 92 } });
    expect(api.quickRegister.mock.calls).toEqual(savePaths.map((path) => [path, "/photos/photo.cr3"]));
    expect(progress.mock.calls).toEqual([[1], [2], [3]]);
    expect(api.processAndSave).not.toHaveBeenCalled();
    expect(api.saveImage).not.toHaveBeenCalled();
    expect(encodeCanvas).not.toHaveBeenCalled();
    // The format the first path's.
    expect(await saveDocument(doc, env, { slices: { savePaths: PATHS(3, "jpg") } })).toMatchObject({ encode: { format: "jpeg", quality: 92 } });
    const without = { ...env, layout: { ...env.layout, wantedLogos: { "frame/logo": null } } };
    expect((await saveDocument(doc, without, { slices: { savePaths: PATHS(3) } })).missingLogos).toBe(1);
    expect(api.processAndSavePanels.mock.calls[1][0]).not.toHaveProperty("metadataPath");
  });

  // A smaller picture of the photo (where the whole of it was not decoded): the main process
  // cuts the file's own size, which the plan does not know, and what is handed back is of
  // that, not of the plan's.
  it("of a smaller picture of the photo are the file's own size, as the main process cuts it", async () => {
    const picture = Object.assign(r.picture("photo", 600, 400), { downsampled: true });
    const { doc, env } = slicedOf(bare, 3, { picture });
    const { region } = resolveSlices(doc, env.layout);
    const saved = await saveDocument(doc, env, { slices: { savePaths: PATHS(3) } });
    const [[args]] = api.processAndSavePanels.mock.calls;
    expect(args).toMatchObject({ lattice: { expected: null }, size: null, region, count: 3 });
    expect(saved).toMatchObject({ route: "sharp", board: FILE, windows: sliceWindows(region, 3, FILE), smaller: null });
    expect(saved.files.map(({ width, height }) => [width, height])).toEqual([[280, 373], [280, 373], [280, 373]]);
  });

  // D5: whatever size the artboard is exported at. The layout the editor has of a photo with
  // anything but it on the artboard knows the photo's pixels (useLayoutEnv's renditions), and
  // has the scale it was laid out at: nodes hidden on it are enough. Where they are all that
  // is drawn, the photo turned and cut, the main process cuts it; where a hidden template
  // left its margin, a canvas.
  const laidOutAt = (entry, scale) => {
    const doc = setExportScale(entry.doc, scale);
    const layout = resolveArtboard(doc, { ...corpusEnv(entry.exif), renditions: { [photoOf(doc).source.sid]: entry.s1 } });
    return { doc: setSliceCount(doc, 2, layout), env: { ...envOf(entry), layout } };
  };
  it("are of the photo's own size, whatever size the artboard is exported at, cut by the main process where it is the photo alone", async () => {
    // Its two texts both hidden.
    const attached = layerGroups().frame().find(({ name }) => name === "layers/hidden-attached");
    const hidden = { ...attached, doc: setShown(attached.doc, photoOf(attached.doc).children.map(({ id }) => id), false) };
    const { doc, env } = laidOutAt(hidden, { mode: "long-edge", px: 512 });
    expect(env.layout.pxPerR).toBeGreaterThan(0);
    // Saved as one file, it is the size asked for, on a canvas.
    expect(await saveDocument(doc, env, AS)).toMatchObject({ route: "canvas", width: 512, height: 341 });
    const saved = await saveDocument(doc, env, { slices: { savePaths: PATHS(2) } });
    const { region } = resolveSlices(doc, env.layout);
    expect(api.processAndSavePanels.mock.calls[0][0]).toMatchObject({ size: { w: 1200, h: 800 }, count: 2, lattice: { expected: expect.any(Object) } });
    expect(saved).toMatchObject({ route: "sharp", board: { w: 1200, h: 800 }, windows: sliceWindows(region, 2, { w: 1200, h: 800 }), smaller: null });
  });

  it("are of the photo's own size on a canvas where a hidden template left its margin", async () => {
    const hidden = layerGroups().frame().find(({ name }) => name === "layers/hidden-instance");
    const { doc, env } = laidOutAt(hidden, { mode: "long-edge", px: 512 });
    expect(await saveDocument(doc, env, AS)).toMatchObject({ route: "canvas", width: 512, height: 381 });
    const saved = await saveDocument(doc, env, { slices: { savePaths: PATHS(2) } });
    expect(saved).toMatchObject({ route: "canvas", board: { w: 1080, h: 804 }, smaller: null });
    expect(encodes.slice(-2).map(({ size }) => size)).toEqual([[1080, 804], [1080, 804]]);
    expect(api.processAndSavePanels).not.toHaveBeenCalled();
  });

  it("are drawn once on a canvas where there is more than the photo, and each panel's block of it encoded and written", async () => {
    const { doc, env } = slicedOf(text, 3);
    const { region } = resolveSlices(doc, env.layout);
    const savePaths = PATHS(3, "webp");
    const order = [];
    api.saveImage.mockImplementation(async (path) => { order.push(["write", path]); });
    api.quickRegister.mockImplementation(async (path) => { order.push(["register", path]); return { asset_id: "saved" }; });
    const progress = vi.fn((n) => order.push(["progress", n]));
    const saved = await saveDocument(doc, env, { slices: { savePaths, onProgress: progress }, metadataPath: "/photos/photo.cr3", quality: 80 });
    const windows = sliceWindows(region, 3, { w: 1080, h: 680 });
    expect(saved).toEqual({ files: filesOf(savePaths, windows), route: "canvas", windows, board: { w: 1080, h: 680 }, smaller: null, encode: { format: "webp", quality: 80 } });
    expect(api.processAndSavePanels).not.toHaveBeenCalled();
    // One canvas, the artboard's size, a block of it a file: a WebP handed to the main
    // process lossless, its EXIF the RAW's.
    expect(encodes.map(({ size, mime, quality, rect }) => [size, mime, quality, rect])).toEqual(windows.map((rect) => [[1080, 680], "image/png", undefined, rect]));
    expect(new Set(encodes.map(({ canvas }) => canvas)).size).toBe(1);
    expect(api.saveImage.mock.calls).toEqual(savePaths.map((path) => [path, "bytes", "/photos/photo.jpg", { quality: 80, exifPath: "/photos/photo.cr3" }]));
    expect(order).toEqual(savePaths.flatMap((path, i) => [["write", path], ["register", path], ["progress", i + 1]]));
    // Given back once every panel is written.
    expect(encodes[0].canvas.width).toBe(0);
  });

  it("are drawn on a canvas where there is a LUT, a template or a camera", async () => {
    const bar = layerGroups().frame().find(({ name }) => name === "layers/bar-id");
    const camera = edgeGroups().cameras().find(({ name }) => name === "edge/1200x800/camera-screen-stack-plain-7");
    for (const entry of [graded, bar, camera]) {
      const pictures = { ...layerDrawer(new Map()), loadLayerPictures: async () => {} };
      const { doc, env } = slicedOf(entry, 2, { pictures, mockupImage: async () => r.picture("camera", 3000, 2000) });
      const saved = await saveDocument(doc, env, { slices: { savePaths: PATHS(2) } });
      expect(saved.route, entry.name).toBe("canvas");
      expect(saved.files, entry.name).toHaveLength(2);
    }
    expect(api.processAndSavePanels).not.toHaveBeenCalled();
    expect(encodes).toHaveLength(6);
  });

  // D5 on a canvas: a layout with the photo's pixels, at a long edge of 2048.
  it("on a canvas are of the photo's own size whatever size the artboard is exported at", async () => {
    const s1 = { w: 3000, h: 2000 };
    const made = edited(s1, { nodes: [words("t")], scale: { mode: "long-edge", px: 2048 } });
    const doc = setSliceCount(made.doc, 2, made.layout);
    const sources = { [photoOf(doc).source.sid]: { picture: r.picture("photo", s1.w, s1.h), pixelPath: "/photos/photo.jpg", version: "as loaded" } };
    const env = { layout: made.layout, sources, pictures: layerDrawer(new Map()), grade: () => null };
    expect(await saveDocument(doc, env, AS)).toMatchObject({ width: 2048, height: 1365 });
    const saved = await saveDocument(doc, env, { slices: { savePaths: PATHS(2) } });
    const { region } = resolveSlices(doc, made.layout);
    expect(saved).toMatchObject({ route: "canvas", board: s1, windows: sliceWindows(region, 2, s1), smaller: null });
    expect(encodes.slice(-2).map(({ size }) => size)).toEqual([[3000, 2000], [3000, 2000]]);
  });

  // Plan 10, D9: no larger than a canvas draws, the same region and count cut on the
  // smaller artboard; for the one save.
  it("past what a canvas draws are cut of the artboard drawn as large as one draws, and say so", async () => {
    const { doc, env } = slicedOf(text, 3);
    const { region } = resolveSlices(doc, env.layout);
    hooks().setCanvasAreaLimit(200_000);
    const saved = await saveDocument(doc, env, { slices: { savePaths: PATHS(3) } });
    const { board } = saved;
    expect(board.w * board.h).toBeLessThanOrEqual(200_000);
    expect(board.w * board.h).toBeGreaterThan(199_000);
    const windows = sliceWindows(region, 3, board);
    const widths = windows.map(({ width }) => width);
    expect(saved).toMatchObject({ route: "canvas", windows, smaller: { ...board, panel: { w: [Math.min(...widths), Math.max(...widths)], h: windows[0].height } } });
    expect(encodes.map(({ size, rect }) => [size, rect])).toEqual(windows.map((rect) => [[board.w, board.h], rect]));
    expect(saved.files.map(({ width }) => width)).toEqual(widths);
    // The limit is the one save's: the next is the artboard's own size.
    expect(await saveDocument(doc, env, { slices: { savePaths: PATHS(3) } })).toMatchObject({ board: { w: 1080, h: 680 }, smaller: null });
  });

  it("of a smaller picture of the photo drawn on a canvas are its size, and say so", async () => {
    const picture = Object.assign(r.picture("photo", 660, 440), { downsampled: true });
    const { doc, env } = slicedOf(text, 2, { picture });
    const saved = await saveDocument(doc, env, { slices: { savePaths: PATHS(2) } });
    expect(saved).toMatchObject({ route: "canvas", board: { w: 594, h: 374 }, smaller: { w: 594, h: 374, panel: { h: saved.windows[0].height } } });
  });

  // D9: as Save As, where the main process cannot (the file gone, its cut not the plan's).
  it("are drawn on a canvas where the main process cannot cut them, or is one that cannot", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { doc, env } = slicedOf(bare, 3);
    api.processAndSavePanels.mockRejectedValueOnce(new Error("lattice-mismatch: the plan's artboard is 840×640, the file's cut 841×640"));
    const saved = await saveDocument(doc, env, { slices: { savePaths: PATHS(3) } });
    expect(saved).toMatchObject({ route: "canvas", board: { w: 840, h: 640 }, smaller: null });
    expect(error.mock.calls[0][0]).toBe("[saveSlices] Native sharp cut failed, falling back to canvas:");
    expect(api.saveImage).toHaveBeenCalledTimes(3);
    expect(api.quickRegister).toHaveBeenCalledTimes(3);
    // A main process from before R3's (a dev window not restarted), another program's file.
    api.has.mockImplementation((name) => name !== "processAndSavePanels");
    expect(await saveDocument(doc, env, { slices: { savePaths: PATHS(3) } })).toMatchObject({ route: "canvas" });
    api.has.mockReturnValue(true);
    api.fileVersion.mockResolvedValueOnce("written since");
    expect(await saveDocument(doc, env, { slices: { savePaths: PATHS(3) } })).toMatchObject({ route: "canvas" });
    expect(api.processAndSavePanels).toHaveBeenCalledTimes(1);
    // One from before R3 has the method, takes `region` for the old split's, and answers
    // with a list of what it wrote: the canvas writes the slices over it.
    api.saveImage.mockClear();
    api.processAndSavePanels.mockResolvedValueOnce([{ path: "/out/photo_split_1.png", width: 280, height: 640, index: 0 }]);
    expect(await saveDocument(doc, env, { slices: { savePaths: PATHS(3) } })).toMatchObject({ route: "canvas", board: { w: 840, h: 640 } });
    expect(api.saveImage.mock.calls.map(([path]) => path)).toEqual(PATHS(3));
    expect(error.mock.calls.at(-1)[1].message).toMatch(/not the slices'/);
  });

  // A text whose part on the file is itself past what a canvas draws (a limit of 1000 px,
  // the e2e's backdoor): the save fails with LayerTooLarge, and nothing is written, as Save
  // As, over the photo or as slices (drawn once, before the first panel).
  it("with a layer too large to draw are not written, nor is the file or the photo", async () => {
    hooks().setLayerCanvasLimit(1000);
    try {
      const { doc, env } = slicedOf(text, 3);
      await expect(saveDocument(doc, env, { slices: { savePaths: PATHS(3) } })).rejects.toBeInstanceOf(LayerTooLarge);
      await expect(saveDocument(text.doc, envOf(text), AS)).rejects.toBeInstanceOf(LayerTooLarge);
      await expect(saveDocument(text.doc, envOf(text), OVER)).rejects.toBeInstanceOf(LayerTooLarge);
    } finally {
      hooks().setLayerCanvasLimit(null);
    }
    expect(encodes).toEqual([]);
    expect(api.saveImage).not.toHaveBeenCalled();
    expect(api.overwriteOriginal).not.toHaveBeenCalled();
    expect(api.quickRegister).not.toHaveBeenCalled();
    // Every canvas they made is let go of (made 0 wide), not left to be collected.
    const widths = new Map();
    for (const [on, key, v] of r.log) if (/^c\d+$/.test(on) && key === "width") widths.set(on, v);
    expect(widths.size).toBeGreaterThan(0);
    expect([...widths].filter(([, width]) => width !== 0)).toEqual([]);
    // And under Chromium's limit, the same saves are made.
    await saveDocument(text.doc, envOf(text), AS);
    expect(api.saveImage).toHaveBeenCalledTimes(1);
  });

  it("are not written over the photo, nor of fewer paths than panels, nor without the photo's picture", async () => {
    const { doc, env } = slicedOf(bare, 3);
    await expect(saveDocument(doc, env, { ...OVER, slices: { savePaths: PATHS(3) } })).rejects.toThrow(RangeError);
    await expect(saveDocument(doc, env, { slices: { savePaths: PATHS(2) } })).rejects.toThrow(/2 paths for 3 panels/);
    await expect(saveDocument(doc, envOf(bare, { picture: null }), { slices: { savePaths: PATHS(3) } })).rejects.toThrow("Image not loaded");
    expect(api.overwriteOriginal).not.toHaveBeenCalled();
    expect(api.processAndSavePanels).not.toHaveBeenCalled();
    expect(api.saveImage).not.toHaveBeenCalled();
  });
});
