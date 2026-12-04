import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeFrames, mirrorGeometry, turnGeometry } from "../../../../shared/editGeometry.mjs";
import { photoPoint } from "../../../testing/photoPoint";
import { SoftCanvas } from "../../../testing/softCanvas";
import { photoOf } from "../doc/commands";
import { createEditHistory } from "../doc/editHistory";
import { resolveArtboard } from "../doc/layout";
import { photoDoc } from "../doc/photoDoc";
import { EXIF, envOf } from "../doc/testing/todaysFrame";
import { turnEdit } from "../state/cropGestures";
import { BASE_STATE } from "../state/editorStateModel";
import { createDefaultLayer, createStickerLayer } from "../textState";
import { savedEdit } from "./saveArgs";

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
const { OverwriteRefused } = await import("../overwriteRefused");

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

  // Cut out of it, the edit would be of another picture than the one on screen.
  it("nor out of a file that another program wrote after the editor loaded it", async () => {
    const loaded = edit({ sourceVersion: "as loaded" });
    api.fileVersion.mockResolvedValueOnce("as loaded");
    await saveEditedImage(loaded);
    expect(api.fileVersion.mock.calls).toEqual([["/photos/photo.jpg"]]);
    expect(api.processAndSave).toHaveBeenCalledTimes(1);
    api.fileVersion.mockResolvedValueOnce("another");
    await expect(saveEditedImage(loaded)).rejects.toThrow("Image not loaded");
    api.fileVersion.mockRejectedValueOnce(new Error("gone"));
    await expect(saveEditedImage(loaded)).rejects.toThrow("Image not loaded");
    expect(api.processAndSave).toHaveBeenCalledTimes(1);
    // An edit that doesn't say which version it is of (an agent's) isn't asked about.
    await saveEditedImage(edit());
    expect(api.fileVersion).toHaveBeenCalledTimes(3);
    expect(api.processAndSave).toHaveBeenCalledTimes(2);
  });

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

// Over the photo itself, from the copy of it the editor holds.
describe("an overwrite", () => {
  const over = (patch) => edit({
    savePath: "/photos/photo.jpg", sourcePath: "/held/1/photo.jpg", overwriteId: "1", downsampledLabel: "too large", ...patch,
  });
  const picture = (patch) => ({ naturalWidth: 90, naturalHeight: 60, width: 90, height: 60, ...patch });

  afterEach(() => vi.restoreAllMocks());

  it("of only geometry is cut by the main process, which knows the copy", async () => {
    expect(await saveEditedImage(over())).toEqual({ assetId: "photo", catalog: { asset_id: "photo" } });
    expect(api.overwriteOriginal.mock.calls).toEqual([
      ["1", { transform: { quarterTurns: 1, freeAngle: 0, flipX: true, flipY: false, crop: CROP } }],
    ]);
    expect(api.processAndSave).not.toHaveBeenCalled();
    expect(api.saveImage).not.toHaveBeenCalled();
    // The photo's own record is brought up to date, no version is added.
    expect(api.quickRegister).not.toHaveBeenCalled();
  });

  it("of a photo the catalog doesn't have, or couldn't take in, is saved all the same", async () => {
    api.overwriteOriginal.mockResolvedValueOnce({ path: "/photos/photo.jpg", catalog: null });
    expect(await saveEditedImage(over())).toEqual({ assetId: null, catalog: null });
    api.overwriteOriginal.mockResolvedValueOnce({ path: "/photos/photo.jpg", catalog: { status: "not_in_catalog", asset_id: null } });
    expect((await saveEditedImage(over())).assetId).toBe(null);
  });

  // A canvas has less of the photo than the file does, and after this the file
  // has no more than that.
  it("that fails in the main process is not drawn on a canvas instead", async () => {
    api.overwriteOriginal.mockRejectedValueOnce(new Error("sharp"));
    await expect(saveEditedImage(over())).rejects.toThrow("sharp");
    expect(api.overwriteOriginal).toHaveBeenCalledTimes(1);
  });

  it("with nothing left of the edit is the copy itself, not another encoding of it", async () => {
    const saved = await saveEditedImage(over({ quarterTurns: 0, flipX: false, normalizedCrop: null, restoreOriginal: true }));
    expect(saved).toEqual({ assetId: "photo", catalog: { asset_id: "photo" } });
    expect(api.overwriteOriginal.mock.calls).toEqual([["1", { original: true }]]);
  });

  it("the main process refuses says why", async () => {
    api.overwriteOriginal.mockResolvedValueOnce({ refused: "changed" });
    const error = await saveEditedImage(over()).catch((err) => err);
    expect(error).toBeInstanceOf(OverwriteRefused);
    expect(error.reason).toBe("changed");
  });

  it("does not make the photo smaller: a picture shown at less than its size is not written over it", async () => {
    const patch = { sourceImage: picture({ downsampled: true }), transformedPreview: {}, layers: [{ id: "t", type: "text" }] };
    await expect(saveEditedImage(over(patch))).rejects.toThrow("too large");
    expect(api.overwriteOriginal).not.toHaveBeenCalled();
  });
});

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
  const save = (patch = {}) => saveEditedImage({
    savePath: "/out/photo_edited.png", sourcePath: "/photos/photo.jpg", sourceImage: blue(), transformedPreview: {},
    quarterTurns: 0, freeAngle: 0, flipX: false, flipY: false, normalizedCrop: null,
    canvasPad: null, canvasBg: { mode: "solid", color: "#ffffff" }, canvasScrim: null,
    layers: [{ id: "behind", type: "sticker", x: 0.5, y: 0.5, zPosition: 0.5 }],
    depthField: field(), depthFeather: 0.5,
    drawLayersToCtx: paint, isLayerRenderable: () => true, ...patch,
  });

  beforeEach(() => {
    canvases.length = 0;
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
  afterEach(() => vi.unstubAllGlobals());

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

  for (const [name, pad] of [["no margins", null], ["margins", { top: 0.1, right: 0.04, bottom: 0.31, left: 0.13 }]]) {
    it(`goes behind the photo's own near parts however it is turned, mirrored, straightened and cut: ${name}`, async () => {
      let cases = 0;
      for (const quarterTurns of [0, 1, 2, 3]) {
        for (const [flipX, flipY] of [[false, false], [true, false], [false, true], [true, true]]) {
          for (const freeAngle of [0, 14]) {
            for (const normalizedCrop of [null, { x: 0.3, y: 0.2, width: 0.5, height: 0.6 }]) {
              const geometry = { quarterTurns, flipX, flipY, freeAngle, normalizedCrop };
              await save({ ...geometry, canvasPad: pad });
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
      expect(cases).toBe(4 * 4 * 2 * 2);
    });
  }

  it("is drawn the same on a photo with a LUT", async () => {
    const gradeContent = async (canvas) => {
      const graded = new SoftCanvas(canvas.width, canvas.height);
      graded.pixels.set(canvas.pixels);
      return graded;
    };
    await save({ quarterTurns: 1, gradeContent });
    const { seen } = check({ quarterTurns: 1, s1: { w: 90, h: 60 }, normalizedCrop: WHOLE }, { x: 0, y: 0, width: 60, height: 90 }, "LUT");
    expect(Math.min(...seen)).toBeGreaterThan(100);
  });

  it("is drawn the same over the photo itself, and no other file is written", async () => {
    expect(await save({ quarterTurns: 1, overwriteId: "1" })).toMatchObject({ assetId: "photo" });
    const { seen } = check({ quarterTurns: 1, s1: { w: 90, h: 60 }, normalizedCrop: WHOLE }, { x: 0, y: 0, width: 60, height: 90 }, "overwrite");
    expect(Math.min(...seen)).toBeGreaterThan(100);
    expect(api.overwriteOriginal.mock.calls).toEqual([["1", { bytes: new Uint8Array() }]]);
    expect(api.saveImage).not.toHaveBeenCalled();
    expect(api.quickRegister).not.toHaveBeenCalled();
  });

  it("takes one canvas of the output's size, and gives it back", async () => {
    const layer = { id: "t", type: "text", x: 0.5, y: 0.5 };
    await save({ layers: [layer, { ...layer, zPosition: 1 }, { ...layer, zPosition: null }] });
    expect(canvases.length).toBe(1); // the photo's cut: nothing here goes behind anything
    canvases.length = 0;
    await save({ layers: [layer, { ...layer, zPosition: 0.5 }, { ...layer, zPosition: 0.5 }, { ...layer, zPosition: 0.2 }] });
    // And one a layer that does, an occlusion a position.
    expect(canvases.length).toBe(1 + 3 + 2);
    expect(canvases.filter((canvas) => canvas.width === S1.width)).toEqual([]);
  });

  it("is drawn once the pictures of what is drawn are there", async () => {
    let there;
    const loadLayerPictures = vi.fn(() => new Promise((resolve) => { there = resolve; }));
    const seen = { id: "s", type: "sticker", x: 0.5, y: 0.5 };
    paint.mockClear();
    const saving = save({ layers: [seen, { id: "other", type: "image" }], isLayerRenderable: ({ type }) => type === "sticker", loadLayerPictures });
    await new Promise((resolve) => { setTimeout(resolve); });
    expect(loadLayerPictures.mock.calls).toEqual([[[seen]]]);
    expect(canvases).toEqual([]);
    there();
    await saving;
    expect(paint.mock.calls.map(([, , , [{ id }]]) => id)).toEqual(["s"]);
    expect(file.at(80, 50)).toEqual([255, 0, 0, 255]);
  });

  // The preview's margins are the layout's (doc/layout.js), worked out on a photo of no
  // pixels of its own. Worked out again on the file's, a ratio's came out otherwise: on a
  // 16:9 canvas of a 15519 × 8736 crop by 5.8 px. So the file is given them.
  it("has the margins it is given as they are laid out, in the content's short edges", async () => {
    const layoutPad = { top: 0.25, right: 0.1, bottom: 0.5, left: 0.4 };
    const margins = { depthField: null, layers: [], canvasPad: { top: 0.1, right: 0, bottom: 0, left: 0 }, canvasAspect: "1:1" };
    await save({ ...margins, layoutPad });
    // The photo's short edge is 60 px.
    expect([file.width, file.height]).toEqual([90 + 0.5 * 60, 60 + 0.75 * 60]);
    // The photo begins 24 px in and 15 down.
    expect(file.at(25, 16)).toEqual([0, 0, 255, 255]);
    expect(file.at(22, 16)).toEqual([255, 255, 255, 255]);
    expect(file.at(25, 13)).toEqual([255, 255, 255, 255]);
    // Else they are worked out here: the user's, widened to the ratio.
    await save(margins);
    expect([file.width, file.height]).toEqual([90, 90]);
  });

  it("is drawn whole on a photo without a depth field", async () => {
    await save({ depthField: null });
    expect(file.at(80, 50)).toEqual([255, 0, 0, 255]);
    await save();
    expect(file.at(80, 50)).toEqual([0, 0, 255, 255]);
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
  afterEach(() => vi.unstubAllGlobals());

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
  async function save(history, canvas) {
    let mark = null;
    const drawn = [];
    await saveEditedImage({
      savePath: "/out/photo_edited.png", sourcePath: "/photos/photo.jpg", sourceImage: photoWithMark(), transformedPreview: {},
      ...savedEdit({ state: { ...history.state, canvas: { ...history.state.canvas, ...canvas } }, layers: history.layers, depthFeather: history.feather }),
      isLayerRenderable: () => true,
      drawLayersToCtx(ctx, width, height, [{ x, y, rotation, scale, fontSize }]) {
        mark ??= middleOfRed(ctx.canvas);
        drawn.push({
          off: Math.hypot(x * width - mark[0], y * height - mark[1]), rotation, size: (scale ?? fontSize / 1920) * width,
        });
      },
    });
    return drawn;
  }

  const cases = [
    ["whole", { cx: 0.5, cy: 0.5, w: 1, h: 1 }, 0, null],
    ["cropped, with margins", { cx: 0.35, cy: 0.5, w: 0.5, h: 0.6 }, 0, { pad: { top: 0.1, right: 0.05, bottom: 0.3, left: 0.125 } }],
    ["straightened", { cx: 0.4, cy: 0.5, w: 0.5, h: 0.5 }, 12, null],
  ].flatMap(([name, crop, freeAngle, canvas]) => ["R", "LV", "RHR", "HVRL"].map((keys) => [name, keys, { crop, freeAngle, canvas }]));

  it.each(cases)("%s, by %s: are on the same of it, upright and as large", async (_name, keys, { crop, freeAngle, canvas }) => {
    const history = createEditHistory({ get: () => ({ zoom: 1 }), set: () => {} });
    history.setPhoto({ s1: S1, source: null });
    history.record({ ...BASE_STATE, crop, freeAngle });
    const { P, s2, s3, crop: box } = makeFrames(photoOf(history.live.doc).geometry, { s1: S1 });
    const [x, y] = P("S1n", "S3")([MARK.u, MARK.v]);
    const at = { x: (x - s3.w / 2 + box.cx) / s2.w, y: (y - s3.h / 2 + box.cy) / s2.h, rotation: 20 };
    history.commitLayers([
      createDefaultLayer({ text: "A", fontSize: 80, ...at }),
      createStickerLayer({ stickerPath: "/s.png", naturalWidth: 9, naturalHeight: 6 }, { scale: 0.2, ...at }),
    ]);
    const before = await save(history, canvas);
    for (const key of keys) {
      const { geometry } = photoOf(history.live.doc);
      const to = turnEdit({ geometry, zoom: 1 }, BUTTONS[key](geometry), { width: S1.w, height: S1.h }, { width: 900, height: 700 });
      history.recordGeometry(to.geometry, { zoom: to.zoom });
    }
    const after = await save(history, canvas);
    expect([before.length, after.length]).toEqual([2, 2]);
    after.forEach((layer, i) => {
      // Straightened, the cut is off by its rounding, turned or not.
      expect(layer.off).toBeLessThan(freeAngle ? 0.5 : 0.01);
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
  afterEach(() => vi.unstubAllGlobals());
  const save = (patch) => saveEditedImage(edit({
    savePath: "/out/photo_edited.png", sourceImage: { width: S1.w, height: S1.h }, transformedPreview: {},
    quarterTurns: 0, flipX: false, normalizedCrop: null, canvasAspect: "16:9", canvasBg: { mode: "solid", color: "#ffffff" },
    drawLayersToCtx: () => {}, ...patch,
  }));

  it("has the margins the preview is laid out with", async () => {
    const { pad } = resolveArtboard(photoDoc({ s1: S1, size: { aspect: "16:9" } }), envOf(EXIF["Canon R5"]));
    expect(pad).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
    await save({ layoutPad: pad });
    expect(written).toEqual([S1.w, S1.h]);
    // Worked out on the file's pixels.
    await save({});
    expect(written).toEqual([S1.w + 12, S1.h]);
  });
});
