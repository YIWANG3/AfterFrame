// A document with groups, saved: in opaque ones every call is the one of the save without
// them, over the corpus; what is in one that is seen through is drawn first, each thing as
// it is, and then once as opaque as the group is, on a canvas that is let go of.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createGroup, validateDoc } from "../../../../shared/editDocument.mjs";
import { SoftCanvas } from "../../../testing/softCanvas";
import { recorder } from "./testing/recordingContext";

vi.mock("../../../api", () => ({
  default: {
    has: () => true,
    fileVersion: async () => "as loaded",
    processAndSave: async () => ({}),
    saveImage: async () => {},
    quickRegister: async () => ({ asset_id: "saved" }),
  },
}));
const encoded = vi.hoisted(() => ({ as: null }));
vi.mock("./encodeCanvas", () => ({ encodeCanvas: async (canvas) => encoded.as?.(canvas) ?? "bytes" }));

const { saveDocument } = await import("./saveDocument");
const { createBoardLayout } = await import("../doc/boardLayout");
const { boardOf, photoOf, setBoardChildren, setGeometry, setNodeFields } = await import("../doc/commands");
const { gathered, withChildren } = await import("../doc/nodeTree");
const { drawnPath } = await import("../doc/pictures");
const { seenLeaves } = await import("../doc/seenNodes");
const { layerDrawer } = await import("./drawLayers");
const { fontHasGlyph } = await import("./frameGlyphs");
const { crowded, inGroups } = await import("./testing/groupedDocs");
const { corpusEnv, corpusGroups, layerGroups, marginGroups } = await import("./testing/saveCorpus");

const FIELD = { fw: 48, fh: 32 };
const AS = { savePath: "/out/saved.png" };

const layoutsOf = (entry) => createBoardLayout({ s1: entry.s1, blobs: entry.blobs, env: () => corpusEnv(entry.exif) });

function envOf(entry, doc, { picture, pictures, depth = null }) {
  const { sid } = photoOf(doc).source;
  return {
    layout: layoutsOf(entry).layoutOf(doc), blobs: entry.blobs, pictures, depth: { [sid]: depth },
    sources: { [sid]: { picture, pixelPath: "/photos/photo.jpg", version: "as loaded" } },
    mockupImage: async () => null,
    grade: (lut) => lut && (async (canvas) => canvas),
  };
}

afterEach(() => {
  encoded.as = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// ── By its calls ─────────────────────────────────────────────────────────────

// Every call of a save of `doc`, an entry's with more on it (`crowded`), in groups or not.
async function callsOf(entry, doc, { drawLayersToCtx } = {}) {
  const r = recorder();
  vi.stubGlobal("document", r.document);
  let depth = null;
  if (entry.depth) {
    const canvas = Object.assign(r.document.createElement("canvas"), { width: FIELD.fw, height: FIELD.fh });
    depth = { canvas, ...FIELD };
  }
  const picture = r.picture("photo", entry.s1.w, entry.s1.h);
  const all = crowded(entry.doc);
  const stickers = seenLeaves(all, layoutsOf(entry).layoutOf(all)).filter(({ type }) => type === "image")
    .map((node) => [node.src || drawnPath(node, entry.blobs), node.natural]);
  const drawer = layerDrawer(new Map(stickers.map(([src, { w, h }]) => [src, r.picture(src, w, h)])));
  const pictures = drawLayersToCtx ? { ...drawer, drawLayersToCtx: drawLayersToCtx(drawer) } : drawer;
  try {
    const saved = await saveDocument(doc, envOf(entry, doc, { picture, pictures, depth }), AS);
    return { log: r.log, saved };
  } catch (error) {
    return { log: r.log, error: error.message };
  }
}

// The canvases of a log that were never let go of (canvasHelpers.releaseCanvasImage).
function leftIn(log) {
  const sizes = new Map();
  for (const [on, key, value] of log) if (key === "width" || key === "height") sizes.set(on, { ...sizes.get(on), [key]: value });
  return [...sizes].filter(([, { width, height }]) => width && height).map(([name]) => name);
}

const GROUPS = { ...corpusGroups(), ...marginGroups() };
const named = (name) => Object.values(layerGroups()).flatMap((make) => make()).find((entry) => entry.name === name);

describe("a save of what is in groups, by its calls", () => {
  // Whether a font has an α is asked of a canvas once a family and kept (frameGlyphs):
  // asked here, it is in no save's calls.
  beforeEach(() => {
    vi.stubGlobal("document", recorder().document);
    for (const family of ["Inter", "Outfit"]) fontHasGlyph(family, "α");
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  for (const [group, make] of Object.entries(GROUPS)) {
    it(`is, in opaque ones, the save without them, call for call: ${group}`, async () => {
      for (const entry of make()) {
        const doc = crowded(entry.doc);
        const grouped = inGroups(doc);
        const withNothing = setBoardChildren(grouped, [
          ...boardOf(grouped).children, createGroup({ id: "empty", opacity: 50 }),
          createGroup({ id: "hidden", opacity: 50, visible: false, children: [{ ...boardOf(doc).children.at(-1), id: "in-hidden" }] }),
        ]);
        expect(validateDoc(withNothing), entry.name).toEqual([]);
        const [without, within] = [await callsOf(entry, doc), await callsOf(entry, withNothing)];
        expect(without.error, entry.name).toBeUndefined();
        expect(without.log.filter(([, call]) => call === "fillText").length, entry.name).toBeGreaterThanOrEqual(4);
        expect(within, entry.name).toEqual(without);
      }
    });
  }

  it("draws what is in one that is seen through on a canvas of the output's size, then that at its opacity, and lets go of it", async () => {
    const entry = named("layers/margin-text");
    const doc = crowded(entry.doc);
    const { log: without } = await callsOf(entry, doc);
    const { log } = await callsOf(entry, inGroups(doc, { onPhoto: 80, inner: 50, onBoard: 30 }));
    const at = (value) => log.map(([on, key, v], i) => (key === "globalAlpha" && v === value ? { on, i } : null)).filter(Boolean);
    // Each group once, the inner one on the outer's canvas, those on the output's.
    const [inner] = at(0.5);
    const [onPhoto] = at(0.8);
    const [onBoard] = at(0.3);
    const drawn = ({ i }) => log[i + 1];
    const [innerCanvas, photoCanvas, boardCanvas] = [inner, onPhoto, onBoard].map((group) => drawn(group)[2]);
    expect(drawn(inner)).toEqual([`${photoCanvas}.ctx`, "drawImage", innerCanvas, 0, 0]);
    expect(onPhoto.on).toBe(onBoard.on);
    const outputCanvas = onPhoto.on.replace(".ctx", "");
    const sizeOf = (canvas) => ["width", "height"].map((side) => log.find(([on, key]) => on === canvas && key === side)[2]);
    for (const canvas of [innerCanvas, photoCanvas, boardCanvas]) {
      expect(sizeOf(canvas)).toEqual(sizeOf(outputCanvas));
      expect(log.filter(([on, key]) => on === `${canvas}.ctx` && key === "imageSmoothingQuality").map(([, , v]) => v)).toContain("high");
    }
    // What comes after is drawn as it was.
    for (const { on, i } of [inner, onPhoto, onBoard]) expect([log[i - 1], log[i + 2]]).toEqual([[on, "save"], [on, "restore"]]);
    expect(inner.i).toBeLessThan(onPhoto.i);
    expect(onPhoto.i).toBeLessThan(onBoard.i);
    // And the same is left as without groups: none of a group's.
    expect(leftIn(log).length).toBe(leftIn(without).length);
    expect(leftIn(log).filter((canvas) => [innerCanvas, photoCanvas, boardCanvas].includes(canvas))).toEqual([]);
  });

  it("takes away what the subject hides of a thing in one, on that thing's own canvas", async () => {
    const entry = named("layers/depth-behind");
    const doc = crowded(entry.doc);
    const { log } = await callsOf(entry, inGroups(doc, { onPhoto: 60 }));
    const masks = log.filter(([, key, value]) => key === "globalCompositeOperation" && value === "destination-out");
    expect(masks.length).toBe(1);
    const group = log.find(([, key, value], i) => key === "drawImage" && log[i - 1][1] === "globalAlpha" && log[i - 1][2] === 0.6 && value)[2];
    const [own] = masks[0][0].split(".");
    expect(own).not.toBe(group);
    expect(log).toContainEqual([`${group}.ctx`, "drawImage", own, 0, 0]);
  });

  it("lets go of every group's canvas where a layer in one cannot be drawn", async () => {
    const entry = named("layers/margin-text");
    const doc = crowded(entry.doc);
    const failing = ({ drawLayersToCtx }) => (ctx, w, h, layers) => {
      if (layers.some(({ id }) => id === "p3")) throw new Error("too large");
      drawLayersToCtx(ctx, w, h, layers);
    };
    const without = await callsOf(entry, doc, { drawLayersToCtx: failing });
    const within = await callsOf(entry, inGroups(doc, { onPhoto: 80, inner: 50 }), { drawLayersToCtx: failing });
    expect([without.error, within.error]).toEqual(["too large", "too large"]);
    expect(leftIn(within.log)).toHaveLength(leftIn(without.log).length);
  });
});

// ── By its pixels ────────────────────────────────────────────────────────────

describe("a save of what is in groups, by its pixels", () => {
  // Every text a square of its colour about its place, as opaque as it is.
  const SIDE = 40;
  const drawLayersToCtx = (ctx, w, h, layers) => {
    for (const { x, y, fillColor, opacity } of layers) {
      ctx.save();
      ctx.globalAlpha = opacity / 100;
      ctx.fillStyle = fillColor;
      ctx.fillRect(Math.round(x * w) - SIDE / 2, Math.round(y * h) - SIDE / 2, SIDE, SIDE);
      ctx.restore();
    }
  };

  // A grey photo of 240 × 160 with a red square and a green one on it, `apart` px from one
  // another, saved: its pixels.
  async function pixelsOf(edit, { apart }) {
    vi.stubGlobal("document", { createElement: () => new SoftCanvas() });
    const [entry] = layerGroups().photo();
    const s1 = { w: 240, h: 160 };
    const picture = new SoftCanvas(s1.w, s1.h);
    picture.getContext("2d").fillStyle = "#808080";
    picture.getContext("2d").fillRect(0, 0, s1.w, s1.h);
    const [words] = photoOf(entry.doc).children;
    const square = (id, x, fillColor) => ({ ...words, id, fillColor, anchor: { u: x / s1.w, v: 0.5 } });
    const whole = setGeometry(entry.doc, { ...photoOf(entry.doc).geometry, crop: { cx: 0.5, cy: 0.5, w: 1, h: 1 } });
    const doc = edit(withChildren(whole, photoOf(whole).id, [square("red", 80, "#ff0000"), square("green", 80 + apart, "#00ff00")]));
    let pixels = null;
    encoded.as = (canvas) => { pixels = { width: canvas.width, data: [...canvas.pixels] }; };
    await saveDocument(doc, envOf({ ...entry, s1 }, doc, { picture, pictures: { loadLayerPictures: async () => {}, drawLayersToCtx } }), AS);
    return { ...pixels, at: (x, y) => pixels.data.slice((y * pixels.width + x) * 4, (y * pixels.width + x) * 4 + 4) };
  }
  const inOne = (opacity) => (doc) => gathered(doc, ["red", "green"], createGroup({ id: "g", opacity }));
  const each = (opacity) => (doc) => ["red", "green"].reduce((out, id) => setNodeFields(out, id, { opacity }), doc);

  it("two that overlap in one of 50 % are as deep where they do as either alone; each at 50 %, one shows through the other", async () => {
    const apart = 20;
    const { width, at } = await pixelsOf(inOne(50), { apart });
    expect(width).toBe(240);
    const near = (rgb) => [...rgb.map((v) => expect.closeTo(v, -0.5)), 255];
    expect(at(65, 80)).toEqual(near([192, 64, 64]));
    expect(at(90, 80)).toEqual(near([64, 192, 64]));
    expect(at(115, 80)).toEqual(at(90, 80));
    const loose = await pixelsOf(each(50), { apart });
    expect(loose.at(115, 80)).toEqual(at(115, 80));
    expect(loose.at(90, 80)).toEqual(near([96, 160, 32]));
  });

  it("two that don't are what each is by itself at the product of the two opacities", async () => {
    const apart = 60;
    const half = await pixelsOf((doc) => inOne(50)(each(60)(doc)), { apart });
    const loose = await pixelsOf(each(30), { apart });
    expect(half.data.filter((v, i) => Math.abs(v - loose.data[i]) > 1)).toEqual([]);
    expect(half.at(80, 80)).not.toEqual(half.at(20, 20));
  });

  it("one that is seen through not at all draws nothing", async () => {
    const none = await pixelsOf(inOne(0), { apart: 20 });
    expect(none.data).toEqual((await pixelsOf(each(0), { apart: 20 })).data);
    expect(none.at(80, 80)).toEqual(none.at(20, 20));
  });
});
