// The recipe a save stores with each file it writes (saveRecipe.js, saveDocument.js): what
// is in it by each way of saving, and what comes of the save where there is none. What of a
// document is stored is shared/editRecipe.test.mjs's and electron/ipc/editAssets.test.js's.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { version as APP_VERSION } from "../../../../package.json";
import { stableHash } from "../../../../shared/editDocument.mjs";
import { makeFrames } from "../../../../shared/editGeometry.mjs";
import { checkRecipe, checkStoredDoc, readRecipe, storedDoc } from "../../../../shared/editRecipe.mjs";
import { recorder } from "./testing/recordingContext";

const encodeCanvas = vi.hoisted(() => vi.fn(async () => "bytes"));
vi.mock("./encodeCanvas", () => ({ encodeCanvas }));
vi.mock("../../../api", () => ({ default: {} }));

const { createBlobStore } = await import("../doc/blobStore");
const { addAttached, photoOf, setNodeFields } = await import("../doc/commands");
const { takeSource } = await import("../doc/photoSources");
const { attachedFromLegacy } = await import("../doc/legacyLayers");
const { createTransition } = await import("../doc/transition");
const { setSliceCount } = await import("../doc/slices");
const { setExportScale } = await import("../doc/artboardCommands");
const { OverwriteRefused } = await import("../overwriteRefused");
const { saveDocument } = await import("./saveDocument");
const { layerDrawer } = await import("./drawLayers");
const { createStickerLayer } = await import("../textState");
const { corpusEnv, layerGroups, sourceGroups } = await import("./testing/saveCorpus");

const bare = sourceGroups().read().find(({ name }) => name === "source/changed-bare"); // cut to 840 × 640
const text = layerGroups().photo()[0];
const [graded] = layerGroups().lut();
const [behind] = layerGroups().depth();

const ORIGIN = "/photos/photo.jpg";
const AS = { savePath: "/out/photo_edited.jpg", originPath: ORIGIN };
const RECIPE = {
  sources: { s1: { assetId: "a", path: ORIGIN, rendition: "original", version: "as loaded", pixelPath: ORIGIN } }, provenance: { via: "editor" },
};
const printOf = (file) => ({ size: file.length, mtimeMs: 1, quick: "0".repeat(40) });
const sha1 = (data) => [...data].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) >>> 0, 7).toString(16).padStart(40, "0");

let r;
let bridge;
beforeEach(() => {
  vi.clearAllMocks();
  r = recorder();
  vi.stubGlobal("document", r.document);
  bridge = {
    has: vi.fn(() => true),
    fileVersion: vi.fn(async () => "as loaded"),
    // The main process's (electron/ipc/editAssets.js), its files left out.
    prepareEditRecipe: vi.fn(async ({ doc, blobs, sources: { s1: { version, pixelPath, ...source } } }) => {
      const stored = storedDoc(doc, {
        sources: { s1: { ...source, fingerprint: printOf(version) } },
        keep: (ref) => (ref.kind === "blob" ? { kind: "asset", sha1: sha1(blobs[ref.sha1]), ext: "png" } : undefined),
      });
      const problem = checkStoredDoc(stored);
      return problem ? { doc: null, ...problem } : { doc: stored, reason: null, at: null };
    }),
    processAndSave: vi.fn(async ({ savePath }) => ({ path: savePath, width: 840, height: 640, fingerprint: printOf(savePath) })),
    processAndSavePanels: vi.fn(async ({ savePaths }) => ({
      size: { w: 840, h: 640 },
      panels: savePaths.map((path, index) => ({
        path, width: 420, height: 640, fingerprint: printOf(path), index, window: { left: index * 420, top: 0, width: 420, height: 640 },
      })),
    })),
    saveImage: vi.fn(async (path) => ({ path, fingerprint: printOf(path) })),
    quickRegister: vi.fn(async (path, origin, { editRecipe } = {}) => ({ asset_id: "new", edit_recipe: editRecipe ? { stored: true } : { dropped: true } })),
    overwriteOriginal: vi.fn(async () => ({ catalog: { asset_id: "photo" } })),
  };
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const envOf = (entry, more = {}) => {
  const transition = createTransition({ s1: entry.s1, blobs: entry.blobs, env: () => corpusEnv(entry.exif) });
  const { sid } = photoOf(entry.doc).source;
  return {
    layout: transition.layoutOf(entry.doc),
    sources: { [sid]: { picture: r.picture("photo", entry.s1.w, entry.s1.h), pixelPath: ORIGIN, version: "as loaded" } },
    blobs: entry.blobs,
    pictures: layerDrawer(new Map()),
    grade: ({ strength }) => (strength > 0 ? async (canvas) => canvas : null),
    api: bridge,
    ...more,
  };
};
const save = (entry, target = {}, env = {}) => saveDocument(entry.doc, envOf(entry, env), { ...AS, recipe: RECIPE, ...target });
const registered = () => bridge.quickRegister.mock.calls;
const recipes = () => registered().map(([, , given]) => given.editRecipe);
// A document whose photo is drawn from a picture that was made of it, the photo's own shape.
const onRepaint = ({ doc, s1 }) => takeSource(doc, {
  sid: "s2", source: { assetId: "r", path: "/photos/repaint.png", s1Aspect: s1.w / s1.h }, via: "repaint", at: "2026-12-23T09:00:00.000Z",
});
const preparedDoc = async () => (await bridge.prepareEditRecipe.mock.results[0].value).doc;

// Sound, and the document it was made with again once it is read back.
async function expectReadBack(recipe) {
  expect(checkRecipe(recipe)).toBe(null);
  const { doc, readOnly } = readRecipe(JSON.stringify(recipe));
  expect(readOnly).toBe(null);
  expect(stableHash(doc)).toBe(stableHash(await preparedDoc()));
}

describe("a new file's recipe", () => {
  it("of a photo cut by the main process", async () => {
    const saved = await save(bare);
    expect(saved).toMatchObject({ route: "sharp", assetId: "new", recipe: { stored: true } });
    expect(saved).not.toHaveProperty("unregistered");
    expect(registered()).toEqual([[AS.savePath, ORIGIN, { editRecipe: expect.anything() }]]);
    const [recipe] = recipes();
    await expectReadBack(recipe);
    expect(recipe.file).toEqual({ format: "jpeg", quality: 92, width: 840, height: 640, fingerprint: printOf(AS.savePath), slice: null });
    expect(recipe.render).toEqual({ route: "sharp", app: APP_VERSION, maskKeys: null });
    expect(recipe.provenance).toEqual({ via: "editor", batchId: null, derivedFrom: null, at: expect.any(String) });
    expect(recipe.doc.sources.s1).toMatchObject({ assetId: "a", path: ORIGIN, rendition: "original", fingerprint: printOf("as loaded") });
    expect(bridge.prepareEditRecipe.mock.calls[0][0].sources).toEqual(RECIPE.sources);
  });

  it("is prepared with the hash of the LUT it is graded by, where the grade knows it", async () => {
    const step = async (canvas) => canvas;
    await save(graded, {}, { grade: () => step });
    expect(bridge.prepareEditRecipe.mock.lastCall[0]).not.toHaveProperty("lutHash");
    await save(graded, {}, { grade: () => Object.assign(step, { hash: async () => "a".repeat(40) }) });
    expect(bridge.prepareEditRecipe.mock.lastCall[0].lutHash).toBe("a".repeat(40));
  });

  it("of what is drawn on a canvas, at its own size, format and quality", async () => {
    const saved = await save(text, { savePath: "/out/a.webp", quality: 70 });
    expect(saved).toMatchObject({ route: "canvas", recipe: { stored: true } });
    const [recipe] = recipes();
    await expectReadBack(recipe);
    expect(recipe.file).toEqual({ format: "webp", quality: 70, width: saved.width, height: saved.height, fingerprint: printOf("/out/a.webp"), slice: null });
    expect(recipe.render.route).toBe("canvas");
  });

  it("names the way that drew the file, not the one tried first", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    bridge.processAndSave.mockRejectedValueOnce(new Error("unsupported image format"));
    await save(bare);
    expect(recipes().map(({ render: { route }, file: { width, height } }) => [route, width, height])).toEqual([["canvas", 840, 640]]);
    expect(bridge.prepareEditRecipe).toHaveBeenCalledTimes(1);
  });

  it.each([["the main process", bare, "sharp"], ["a canvas", text, "canvas"]])("of the slices, each its own, cut by %s", async (_, entry, route) => {
    const env = envOf(entry);
    const savePaths = ["/out/a_1.jpg", "/out/a_2.jpg"];
    const saved = await saveDocument(setSliceCount(entry.doc, 2, env.layout), env, { originPath: ORIGIN, recipe: RECIPE, slices: { savePaths } });
    expect(saved).toMatchObject({ route, recipe: { stored: true } });
    expect(saved.files[0]).toEqual({ path: savePaths[0], width: expect.any(Number), height: expect.any(Number), index: 0, assetId: "new", asset: expect.anything() });
    expect(bridge.prepareEditRecipe).toHaveBeenCalledTimes(1); // the one document, for them all
    await Promise.all(recipes().map(expectReadBack));
    expect(recipes().map(({ file }) => file)).toEqual(saved.files.map(({ path, width, height, index }) => ({
      format: "jpeg", quality: 92, width, height, fingerprint: printOf(path), slice: { index, count: 2 },
    })));
    expect(recipes().map(({ render }) => render.route)).toEqual([route, route]);
  });

  it("names the depth that hid part of a layer, and none where the photo's was cleared", async () => {
    const field = { canvas: r.document.createElement("canvas"), fw: 4, fh: 3, renditionKey: "r1", modelKey: "m1" };
    await save(behind, {}, { depth: { s1: field } });
    await save(behind, {}, { depth: { s1: null } });
    await save(text, {}, { depth: { s1: field } });
    expect(recipes().map(({ render }) => render.maskKeys)).toEqual([{ s1: { renditionKey: "r1", modelKey: "m1" } }, null, null]);
  });

  // An undo while the picture is drawn lets go of what no step has any more.
  it("has the pictures the document had when it was saved, whatever is let go of meanwhile", async () => {
    const blobs = createBlobStore();
    const cat = createStickerLayer({ stickerPath: "data:image/png;base64,cat", naturalWidth: 9, naturalHeight: 6 }, { x: 0.5, y: 0.5, scale: 0.1 });
    const { id: layerId, geometry } = photoOf(bare.doc);
    const doc = addAttached(bare.doc, { layerId, node: attachedFromLegacy(cat, makeFrames(geometry, { s1: bare.s1 }), { blobs }) });
    const saving = save({ ...bare, doc, blobs }, {}, { pictures: { drawLayersToCtx: () => {} } });
    blobs.prune(new Set());
    await saving;
    expect(Object.values(bridge.prepareEditRecipe.mock.calls[0][0].blobs)).toEqual(["data:image/png;base64,cat"]);
    const [recipe] = recipes();
    await expectReadBack(recipe);
    expect(recipe.assets).toEqual([`${sha1("data:image/png;base64,cat")}.png`]);
  });
});

describe("a save without a recipe", () => {
  beforeEach(() => { vi.spyOn(console, "warn").mockImplementation(() => {}); });

  it("whose document cannot be stored is in the library all the same, and an older one's recipe goes", async () => {
    bridge.prepareEditRecipe.mockResolvedValueOnce({ doc: null, reason: "too_large", at: "" });
    expect(await save(bare)).toMatchObject({ assetId: "new", recipe: { stored: false, reason: "too_large" } });
    expect(registered()).toEqual([[AS.savePath, ORIGIN, { editRecipe: null }]]);
    bridge.prepareEditRecipe.mockRejectedValueOnce(new Error("the main process is gone"));
    expect(await save(text)).toMatchObject({ assetId: "new", recipe: { stored: false, reason: "invalid" } });
    expect(recipes()[1]).toBe(null);
  });

  it("whose photo has just left the library, or whose file was written over: as the library says", async () => {
    for (const reason of ["source_not_in_library", "file_changed"]) {
      bridge.quickRegister.mockResolvedValueOnce({ asset_id: "new", edit_recipe: { stored: false, reason } });
      expect(await save(bare)).toMatchObject({ assetId: "new", recipe: { stored: false, reason } });
    }
  });

  it("that could not be registered says that, and nothing of the recipe; with no library open, nothing", async () => {
    bridge.quickRegister.mockRejectedValue(new Error("sidecar down"));
    const saved = await save(bare);
    expect(saved).toMatchObject({ path: AS.savePath, assetId: null, asset: null, unregistered: true });
    expect(saved).not.toHaveProperty("recipe");
    bridge.prepareEditRecipe.mockResolvedValueOnce({ doc: null, reason: "no_library", at: "" });
    const alone = await save(bare);
    expect(alone).toMatchObject({ path: AS.savePath, assetId: null });
    expect(alone).not.toHaveProperty("unregistered");
    expect(alone).not.toHaveProperty("recipe");
  });

  it("that was not written registers nothing", async () => {
    bridge.saveImage.mockRejectedValueOnce(new Error("disk full"));
    await expect(save(text)).rejects.toThrow("disk full");
    expect(bridge.quickRegister).not.toHaveBeenCalled();
  });

  it("of the slices says of them all what one of them has to say", async () => {
    const env = envOf(bare);
    const doc = setSliceCount(bare.doc, 3, env.layout);
    const slices = { savePaths: ["/out/1.jpg", "/out/2.jpg", "/out/3.jpg"] };
    bridge.processAndSavePanels.mockImplementation(async ({ savePaths }) => ({
      size: { w: 840, h: 640 },
      panels: savePaths.map((path, index) => ({ path, width: 280, height: 640, index, window: { left: index * 280, top: 0, width: 280, height: 640 } })),
    }));
    const made = () => saveDocument(doc, env, { originPath: ORIGIN, recipe: RECIPE, slices });
    bridge.quickRegister
      .mockResolvedValueOnce({ asset_id: "1", edit_recipe: { stored: true } })
      .mockResolvedValueOnce({ asset_id: "2", edit_recipe: { stored: false, reason: "file_changed" } });
    expect(await made()).toMatchObject({ recipe: { stored: false, reason: "file_changed" } });
    bridge.quickRegister.mockRejectedValueOnce(new Error("busy"));
    expect(await made()).toMatchObject({ unregistered: true, recipe: { stored: true } });
    expect(await made()).not.toHaveProperty("unregistered");
  });

  it("is what it was where the bridge has none (the web), over the photo, and where none is asked for", async () => {
    bridge.has.mockImplementation((name) => name !== "prepareEditRecipe");
    expect(await save(bare)).not.toHaveProperty("recipe");
    expect(registered()).toEqual([[AS.savePath, ORIGIN]]);
    bridge.has.mockReturnValue(true);
    expect(await save(bare, { recipe: null })).not.toHaveProperty("recipe");
    expect(registered()[1]).toEqual([AS.savePath, ORIGIN]);
    await save(bare, { savePath: ORIGIN, recipe: null, overwrite: { id: "1", restore: false, tooLargeLabel: "" } });
    expect(registered()).toHaveLength(2);
    expect(bridge.prepareEditRecipe).not.toHaveBeenCalled();
  });
});

describe("a file that was saved, written over from its photo", () => {
  const FROM = { version: "of its own file" };
  const over = (entry, target = {}, env = {}) => save(entry, { savePath: "/out/post.jpg", overwrite: { id: "1", from: FROM }, ...target }, env);
  const written = () => bridge.overwriteOriginal.mock.calls;
  beforeEach(() => {
    bridge.overwriteOriginal.mockResolvedValue({ catalog: { asset_id: "post", edit_recipe: { stored: true } } });
  });

  it("is cut by the main process as a new file is, with the photo it is read from and its recipe", async () => {
    await save(bare, { quality: 70 });
    const { sourcePath, savePath, quality, ...transform } = bridge.processAndSave.mock.calls[0][0];
    const saved = await over(bare, { quality: 70 });
    const [[id, { recipe, ...edit }]] = written();
    expect([id, edit]).toEqual(["1", { transform, quality, from: { path: sourcePath, version: "of its own file", metadataPath: null, metadataVersion: null } }]);
    expect(saved).toMatchObject({ assetId: "post", path: "/out/post.jpg", route: "sharp", recipe: { stored: true } });
    // But for what only the file says, which the main process puts in it.
    const [{ file, provenance, ...copys }] = recipes();
    expect(recipe).toMatchObject({ ...copys, provenance: { ...provenance, at: expect.any(String) } });
    expect(recipe.file).toMatchObject({ format: file.format, quality: 70 });
    expect(bridge.quickRegister).toHaveBeenCalledTimes(1); // the copy's: the main process takes it in itself
  });

  it("is drawn as a new file is, the same bytes", async () => {
    await save(text, { quality: 70 });
    const [[, bytes]] = bridge.saveImage.mock.calls;
    expect(await over(text, { quality: 70 })).toMatchObject({ route: "canvas", assetId: "post", recipe: { stored: true } });
    const [[id, { recipe, ...edit }]] = written();
    expect([id, edit]).toEqual(["1", { bytes, quality: 70, from: { path: ORIGIN, version: "of its own file", metadataPath: null, metadataVersion: null } }]);
    expect(recipe).toMatchObject({ render: { route: "canvas" }, doc: recipes()[0].doc });
    expect(encodeCanvas.mock.calls[1].slice(1)).toEqual(encodeCanvas.mock.calls[0].slice(1));
  });

  it("has a RAW's EXIF from the RAW, not the picture it is cut of, each held to its own version", async () => {
    await over(bare, { metadataPath: "/raws/photo.cr3", overwrite: { id: "1", from: { version: null, metadataVersion: "of the RAW" } } });
    expect(written()[0][1].from).toEqual({ path: ORIGIN, version: null, metadataPath: "/raws/photo.cr3", metadataVersion: "of the RAW" });
  });

  // What was made of the photo is no photo's only copy to be written over with: a file that
  // was saved is, the photo itself never (saveDocument.test.js).
  it("is drawn from the version of the photo that is in use, with the photo's own EXIF", async () => {
    const { picture } = envOf(bare).sources.s1;
    const sources = { s2: { picture, pixelPath: "/photos/repaint.png", version: "as loaded" } };
    await over({ ...bare, doc: onRepaint(bare) }, { metadataPath: ORIGIN, overwrite: { id: "1", from: { version: "of the repaint", metadataVersion: "of the photo" } } }, { sources });
    expect(written()[0][1].from).toEqual({ path: "/photos/repaint.png", version: "of the repaint", metadataPath: ORIGIN, metadataVersion: "of the photo" });
  });

  it("is of any size, as a new file is: the photo itself is not there to be made smaller", async () => {
    const half = setExportScale(bare.doc, { mode: "long-edge", px: 420 });
    const photo = { savePath: ORIGIN, recipe: null, overwrite: { id: "1", restore: false, tooLargeLabel: "too large" } };
    await expect(save({ ...bare, doc: half }, photo)).rejects.toThrow(OverwriteRefused);
    expect(await over({ ...bare, doc: half })).toMatchObject({ width: 420, height: 320 });
    const { picture, ...source } = envOf(text).sources.s1;
    const sources = { s1: { ...source, picture: Object.assign(picture, { downsampled: true }) } };
    await expect(save(text, photo, { sources })).rejects.toThrow("too large");
    expect(await over(text, {}, { sources })).toMatchObject({ route: "canvas" });
  });

  it("is drawn on a canvas where the main process can't cut the photo, but not where it is refused or there is no room", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    bridge.overwriteOriginal.mockRejectedValueOnce(new Error("unsupported image format"));
    expect(await over(bare)).toMatchObject({ route: "canvas", recipe: { stored: true } });
    expect(written().map(([, edit]) => Object.keys(edit)[0])).toEqual(["transform", "bytes"]);
    bridge.overwriteOriginal.mockResolvedValueOnce({ refused: "changed" });
    await expect(over(bare)).rejects.toThrow(OverwriteRefused);
    bridge.overwriteOriginal.mockRejectedValueOnce(Object.assign(new Error("no room"), { spaceError: true }));
    await expect(over(bare)).rejects.toThrow("no room");
    expect(written()).toHaveLength(4);
  });

  it("without one says why, once it is in the library", async () => {
    bridge.prepareEditRecipe.mockResolvedValueOnce({ doc: null, reason: "too_large" });
    bridge.overwriteOriginal.mockResolvedValueOnce({ catalog: { asset_id: "post" } });
    expect(await over(bare)).toMatchObject({ recipe: { stored: false, reason: "too_large" } });
    expect(written()[0][1].recipe).toBe(null);
    bridge.overwriteOriginal.mockResolvedValueOnce({ catalog: { asset_id: "post", edit_recipe: { stored: false, reason: "file_changed" } } });
    expect(await over(bare)).toMatchObject({ recipe: { stored: false, reason: "file_changed" } });
    bridge.overwriteOriginal.mockResolvedValueOnce({ catalog: { asset_id: null } });
    expect(await over(bare)).toMatchObject({ recipe: { stored: false, reason: null } });
    bridge.overwriteOriginal.mockResolvedValueOnce({ catalog: null });
    expect(await over(bare)).not.toHaveProperty("recipe"); // the library was busy: said by itself
  });
});

describe("what a save says it is without", () => {
  it("is the stickers that were not drawn, in one file, in slices and over the photo", async () => {
    const missing = { drawLayersToCtx: () => {}, missing: () => ({ stickers: ["a", "b"] }) };
    expect(await save(text, {}, { pictures: missing })).toMatchObject({ missing: 2 });
    expect(await save(text, { savePath: ORIGIN, recipe: null, overwrite: { id: "1", restore: false, tooLargeLabel: "" } }, { pictures: missing })).toMatchObject({ missing: 2 });
    const env = envOf(text, { pictures: missing });
    expect(await saveDocument(setSliceCount(text.doc, 2, env.layout), env, { slices: { savePaths: ["/out/1.jpg", "/out/2.jpg"] } })).toMatchObject({ missing: 2 });
    expect(await save(text)).not.toHaveProperty("missing");
  });

  it("is never its LUT, nor where its layers are: it is not saved", async () => {
    await expect(save(graded, {}, { grade: undefined })).rejects.toThrow("has a LUT");
    await expect(save(graded, {}, { grade: () => null })).rejects.toThrow("has a LUT");
    await expect(save(behind)).rejects.toThrow("behind the subject");
    expect(bridge.prepareEditRecipe).not.toHaveBeenCalled();
    expect(bridge.saveImage).not.toHaveBeenCalled();
    // One of no strength is no LUT.
    const { id, adjustments } = photoOf(graded.doc);
    const off = setNodeFields(graded.doc, id, { adjustments: adjustments.map((lut) => ({ ...lut, strength: 0 })) });
    expect(await save({ ...graded, doc: off })).toMatchObject({ recipe: { stored: true } });
  });
});
