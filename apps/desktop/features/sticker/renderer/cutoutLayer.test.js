import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { validateDoc } from "../../../shared/editDocument.mjs";
import { affine, geometryFromLegacy } from "../../../shared/editGeometry.mjs";
import { createBlobStore } from "../../../src/components/editor/doc/blobStore";
import { createBoardLayout } from "../../../src/components/editor/doc/boardLayout";
import { photoOf, setNodeFields } from "../../../src/components/editor/doc/commands";
import { attachInMiddle, attachNode, newPicture, newText } from "../../../src/components/editor/doc/newNodes";
import { photoDoc } from "../../../src/components/editor/doc/photoDoc";
import { pictureRef } from "../../../src/components/editor/doc/pictures";
import { opened } from "../../../src/components/editor/doc/testing/edit";
import { CANVAS_LIMIT, fitsCanvas } from "../../../src/components/editor/render/canvasLimit";
import { drawablesOf } from "../../../src/components/editor/render/drawables";
import { imageOf, planDocument } from "../../../src/components/editor/render/renderPlan";
import { regionPlanOf } from "../../../src/components/editor/render/renderPhotoRegion";
import { recorder } from "../../../src/components/editor/render/testing/recordingContext";
import { cutoutNode, cutoutPixels, placementOf } from "./cutoutLayer";

const made = vi.hoisted(() => ({ loadImage: null, encodeCanvas: null, inMemoryCopy: null }));
vi.mock("../../../src/utils/loadImage", () => ({ loadImage: (...args) => made.loadImage(...args) }));
vi.mock("../../../src/components/editor/render/encodeCanvas", () => ({ encodeCanvas: (...args) => made.encodeCanvas(...args) }));
vi.mock("../../../src/components/editor/render/inMemoryCopy", () => ({ inMemoryCopy: (...args) => made.inMemoryCopy(...args) }));

const CROP = { x: 0.2503, y: 0.2207, width: 0.5011, height: 0.5503 };
const REGION = { cx: 0.43, cy: 0.52, w: 0.2203, h: 0.2607 };
const S1 = { w: 3001, h: 2003 };
const LARGE = { w: 8256, h: 5504 };

// The ways a photo is held, and what of it is looked at.
const HELD = {
  "a photo as it is": {},
  "a cropped one": { normalizedCrop: CROP },
  "one straightened by 7 degrees": { normalizedCrop: CROP, freeAngle: 7 },
  "one turned right": { normalizedCrop: CROP, quarterTurns: 1 },
  "one upside down": { quarterTurns: 2 },
  "one turned left": { normalizedCrop: CROP, quarterTurns: 3 },
  "a mirrored one": { normalizedCrop: CROP, flipX: true },
  "one mirrored top to bottom": { flipY: true },
  "one turned, mirrored and straightened": { normalizedCrop: CROP, quarterTurns: 1, flipX: true, freeAngle: -7.3 },
  // Its file's tag 6: decoded it is upright, and that is the photo everything is of.
  "one its camera was held on its side for": { s1: { w: 2003, h: 3001 }, normalizedCrop: CROP },
  "a selection": { normalizedCrop: CROP, region: REGION },
  "a selection of one turned left and straightened": { normalizedCrop: CROP, quarterTurns: 3, freeAngle: 7, region: REGION },
  "one of 45 MP, looked at 4096 px long": { s1: LARGE },
  "one of 45 MP, turned and mirrored": { s1: LARGE, quarterTurns: 1, flipX: true },
  "one of 45 MP, straightened": { s1: LARGE, normalizedCrop: { x: 0.15, y: 0.15, width: 0.7, height: 0.7 }, freeAngle: 7 },
  "one with margins": { normalizedCrop: CROP, pad: { top: 0.1, right: 0.1, bottom: 0.25, left: 0.1 } },
};

// A subject in the middle of what is looked at, or against its top left corner, as the
// detection says it: a pixel of room around it in its PNG, but where the picture ends.
function found({ s1 = S1, region = null, ...held }, { atCorner = false, share = [0.37, 0.41] } = {}) {
  const geometry = geometryFromLegacy({ quarterTurns: 0, flipX: false, flipY: false, freeAngle: 0, normalizedCrop: null, ...held });
  const plan = regionPlanOf({ geometry, region, s1 });
  const { w, h } = plan.size;
  const bbox = {
    x: atCorner ? 0 : Math.round(w * 0.11), y: atCorner ? 0 : Math.round(h * 0.13), w: Math.round(w * share[0]), h: Math.round(h * share[1]),
  };
  const corner = { x: Math.max(0, bbox.x - 1), y: Math.max(0, bbox.y - 1) };
  return { s1, geometry, plan, corner, instance: { bbox, width: bbox.w + 2, height: bbox.h + 2, absolutePath: "/tmp/found/instance_0.png" } };
}

// The document of the photo held so with the cut-out on it, and what a save of it draws.
function saved({ s1, geometry, pad = null }, placed) {
  const blobs = createBlobStore();
  const { layoutOf, contextOf } = createBoardLayout({ s1, blobs, env: () => ({ measure: () => 10, renditions: { s1 } }) });
  const bare = photoDoc({ s1, photo: { geometry }, ...(pad && { size: { pad } }) });
  const ctx = contextOf(bare);
  const node = cutoutNode({ dataUrl: "data:image/png;base64,AAAA", name: "cat", ...placed }, { id: "cut", blobs, ctx });
  const doc = attachNode(bare, node);
  const plan = planDocument(doc, layoutOf(doc), { kind: "export" }, { sources: { s1: { ...s1, downsampled: false } } });
  return { doc, plan, drawn: drawablesOf(plan, { blobs }), blobs, node, bare, ctx };
}

const cornersOf = ({ w, h }) => [[0, 0], [w, 0], [w, h], [0, h]];
const offWhole = (v) => Math.abs(v - Math.round(v));

describe("where a found subject goes", () => {
  for (const [what, { pad, ...held }] of Object.entries(HELD)) {
    it(`is over itself, pixel on pixel of the file, on ${what}`, () => {
      const at = found(held);
      const placed = placementOf(at);
      const { doc, plan, drawn: [{ layer }] } = saved({ ...at, pad }, placed);
      expect(validateDoc(doc)).toEqual([]);

      // The file draws it as large as it was cut, on whole pixels, and not turned: as it is.
      const { w, h } = placed.natural;
      const width = layer.scale * plan.size.w;
      const left = layer.x * plan.size.w - width / 2;
      const top = layer.y * plan.size.h - (width * h) / w / 2;
      expect(Math.abs(width - w)).toBeLessThan(1e-6);
      expect(layer.rotation).toBe(0);
      expect(Math.max(offWhole(left), offWhole(top))).toBeLessThan(1e-3);

      // Each of its corners where the file has the point of the photo that was cut there.
      const inFile = affine.mul(imageOf(plan).source.matrix, affine.invert(placed.plan.ops[0].source.matrix));
      for (const corner of cornersOf(placed.natural)) {
        const [x, y] = affine.apply(inFile, corner);
        expect(Math.hypot(x - left - corner[0], y - top - corner[1])).toBeLessThan(2e-3);
      }
    });

    it(`has the shape that was found, all of it and no more around it, on ${what}`, () => {
      const at = found(held);
      const { plan, mask } = placementOf(at);
      const { x, y } = at.corner;
      const lookedAt = affine.mul(plan.ops[0].source.matrix, affine.invert(at.plan.ops[0].source.matrix));
      const corners = cornersOf({ w: at.instance.width, h: at.instance.height });
      for (const [px, py] of corners) {
        const [mx, my] = affine.apply(mask, [px, py]);
        const [ex, ey] = affine.apply(lookedAt, [x + px, y + py]);
        expect(Math.hypot(mx - ex, my - ey)).toBeLessThan(1e-6);
      }
      const box = affine.bbox(corners.map((corner) => affine.apply(mask, corner)));
      for (const room of [box.x, box.y, plan.size.w - box.x - box.w, plan.size.h - box.y - box.h]) {
        expect(room).toBeGreaterThan(-1e-5);
        expect(room).toBeLessThan(1);
      }
    });
  }

  it("is the PNG's own corner where the subject is against the picture's edge: there is no room there", () => {
    for (const held of [{}, { s1: LARGE }, { normalizedCrop: CROP, quarterTurns: 1 }]) {
      const at = found(held, { atCorner: true });
      const { plan, mask } = placementOf(at);
      expect(affine.apply(mask, [0, 0]).every((v) => Math.abs(v) < 1e-6)).toBe(true);
      // The picture's corner is the crop's, on the photo.
      const [from, to] = [at.plan, plan].map(({ ops }) => affine.apply(affine.invert(ops[0].source.matrix), [0, 0]));
      expect(Math.hypot(from[0] - to[0], from[1] - to[1])).toBeLessThan(1e-6);
    }
  });

  it("is cut at the photo's own size, whatever size it was looked at", () => {
    const at = found({ s1: LARGE }, { share: [0.8, 0.7] });
    expect(at.plan.size.w).toBe(4096);
    const { plan, scale } = placementOf(at);
    expect(plan.ops[0].k).toBe(1);
    expect(plan.size.w).toBeGreaterThan(LARGE.w * 0.8);
    expect(scale * LARGE.w).toBeCloseTo(plan.size.w, 6);
  });

  it("is smaller only where no canvas is that large, and as wide on the photo", () => {
    // The last two: their whole px round up past the limit at the size that comes to it.
    for (const s1 of [{ w: 30000, h: 20000 }, { w: 51710, h: 9181 }, { w: 20156, h: 25846 }]) {
      const { geometry, plan: first } = found({ s1 });
      const all = { bbox: { x: 0, y: 0, ...first.size }, width: first.size.w, height: first.size.h };
      const { plan, scale, anchor } = placementOf({ plan: first, geometry, instance: all });
      expect(fitsCanvas(s1, CANVAS_LIMIT)).toBe(false);
      expect(fitsCanvas(plan.size, CANVAS_LIMIT)).toBe(true);
      expect(plan.size.w * plan.size.h).toBeGreaterThan(CANVAS_LIMIT.area * 0.995);
      expect(scale).toBeCloseTo(1, 9);
      expect(anchor.u).toBeCloseTo(0.5, 9);
      expect(anchor.v).toBeCloseTo(0.5, 9);
    }
  });
});

describe("the layer", () => {
  it("is a new picture of this id, of these pixels at this place, on top of what is on the photo", () => {
    const at = found({ normalizedCrop: CROP, quarterTurns: 1 });
    const placed = placementOf(at);
    const { doc, node, blobs, bare, ctx } = saved(at, placed);
    expect(photoOf(doc).children).toEqual([node]);
    expect(blobs.get(node.source.sha1)).toBe("data:image/png;base64,AAAA");
    expect(node).toMatchObject({ id: "cut", type: "image", name: "cat", natural: placed.natural, anchor: placed.anchor, scale: placed.scale, occlusion: null });
    // Nothing but the place is its own: the look is that of one of the library's put on the photo.
    const library = { source: pictureRef("data:image/png;base64,AAAA", blobs), name: "cat", natural: { w: 1, h: 1 } };
    const [sticker] = photoOf(attachInMiddle(bare, newPicture(library, { scale: 0.2 }, { id: "library" }), ctx)).children;
    expect(node.shadowBlur).not.toBe(20);
    expect({ ...node, id: "", anchor: 0, scale: 0, natural: 0 }).toEqual({ ...sticker, id: "", anchor: 0, scale: 0, natural: 0 });
  });

  // With a step the store lets go of what no document has (doc/editHistory.pixels.test.js).
  it("has its pixels where a panel's change waits as it is put in: it is made once that is a step", () => {
    const h = opened();
    h.command((doc) => attachInMiddle(doc, newText({ text: "t" }, { id: "t" }), h.contextOf(doc)));
    const cut = { dataUrl: "data:image/png;base64,AAAA", natural: { w: 90, h: 60 }, anchor: { u: 0.4, v: 0.6 }, scale: 0.2, name: "cat" };
    const { index } = h;
    h.commandCoalesced("t:opacity", (doc) => setNodeFields(doc, "t", { opacity: 40 }));
    h.command((doc) => attachNode(doc, cutoutNode(cut, { id: "cut", blobs: h.blobs, ctx: h.contextOf(doc) })));
    const node = photoOf(h.live.doc).children.at(-1);
    expect([h.index - index, node.id, h.blobs.get(node.source.sha1)]).toEqual([2, "cut", cut.dataUrl]);
  });
});

describe("its pixels", () => {
  let r;
  let photo;
  let shape;
  beforeEach(() => {
    r = recorder();
    vi.stubGlobal("document", r.document);
    vi.stubGlobal("FileReader", class {
      async readAsDataURL(blob) {
        this.result = `data:${blob.type};base64,${btoa(String.fromCharCode(...new Uint8Array(await blob.arrayBuffer())))}`;
        this.onload();
      }
    });
    const decode = (name) => async () => { r.log.push([name, "decode"]); };
    photo = Object.assign(r.picture("photo", S1.w, S1.h), { decode: decode("photo") });
    shape = Object.assign(r.picture("shape", 100, 80), { decode: decode("shape") });
    made.loadImage = vi.fn(async () => shape);
    made.encodeCanvas = vi.fn(async (canvas) => {
      r.log.push(["encode", canvas.width, canvas.height]);
      return new Uint8Array([1, 2, 3]).buffer;
    });
    made.inMemoryCopy = vi.fn(async () => r.picture("copy", 9, 9));
  });
  afterEach(() => vi.unstubAllGlobals());

  const drawing = () => r.log.filter(([on, what]) => on !== "c0" && /^(decode|setTransform|drawImage|globalCompositeOperation|imageSmoothingQuality)$/.test(what) || on === "encode");
  const photoDrawn = (matrix) => [
    ["c0.ctx", "imageSmoothingQuality", "high"],
    ["c0.ctx", "setTransform", ...affine.toCanvas(matrix)], ["c0.ctx", "drawImage", "photo", 0, 0, S1.w, S1.h], ["c0.ctx", "setTransform", 1, 0, 0, 1, 0, 0],
  ];
  const cutTo = (mask) => [
    ["c0.ctx", "globalCompositeOperation", "destination-in"], ["c0.ctx", "setTransform", ...affine.toCanvas(mask)],
    ["c0.ctx", "imageSmoothingQuality", "high"], ["c0.ctx", "drawImage", "shape", 0, 0],
  ];

  it("are the photo's, both pictures decoded first, cut to the shape, encoded off the main thread, and the canvas let go of", async () => {
    const at = found({ freeAngle: 7, normalizedCrop: CROP });
    const { plan, mask, ...where } = placementOf(at);
    const cut = await cutoutPixels({ ...at, source: photo });
    expect(cut).toEqual({ dataUrl: "data:image/png;base64,AQID", ...where });
    expect(made.loadImage).toHaveBeenCalledWith("media:///tmp/found/instance_0.png");
    expect(drawing()).toEqual([
      ["photo", "decode"], ["shape", "decode"],
      ...photoDrawn(plan.ops[0].source.matrix), ...cutTo(mask), ["encode", plan.size.w, plan.size.h],
    ]);
    expect(made.encodeCanvas.mock.calls).toEqual([[expect.anything(), "image/png", undefined, null, { by: "cutout" }]]);
    expect(made.encodeCanvas.mock.calls[0][0]).toMatchObject({ width: 0, height: 0 });
  });

  it("are graded by the photo's LUT before they are cut: at its edges too it is what the file has there", async () => {
    const at = found({});
    const { plan, mask } = placementOf(at);
    const graded = r.picture("graded", 9, 9);
    const grade = vi.fn(async (canvas) => {
      r.log.push(["grade", "drawImage", canvas.width]);
      return graded;
    });
    await cutoutPixels({ ...at, source: photo, grade });
    expect(drawing().slice(2)).toEqual([
      ...photoDrawn(plan.ops[0].source.matrix),
      ["grade", "drawImage", 9],
      ["c0.ctx", "globalCompositeOperation", "copy"], ["c0.ctx", "drawImage", "graded", 0, 0],
      ...cutTo(mask), ["encode", plan.size.w, plan.size.h],
    ]);
    expect(graded).toMatchObject({ width: 0, height: 0 });
  });

  it("are none where something of it fails, and the canvas is let go of all the same", async () => {
    const at = found({});
    let canvas;
    made.encodeCanvas = vi.fn(async (given) => { canvas = given; throw new Error("Failed to encode canvas"); });
    await expect(cutoutPixels({ ...at, source: photo })).rejects.toThrow("Failed to encode canvas");
    expect(canvas).toMatchObject({ width: 0, height: 0 });
    const failing = async () => { throw new Error("no table"); };
    await expect(cutoutPixels({ ...at, source: photo, grade: failing })).rejects.toThrow("no table");
  });
});
