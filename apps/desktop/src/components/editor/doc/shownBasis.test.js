// The numbers the editor shows of a layer (shownBasis.js): on the output, the crop with its
// margins, read of the document and not of the preview; and back to those stored.

import { describe, expect, it } from "vitest";
import { affine, geometryFromLegacy, makeFrames } from "../../../../shared/editGeometry.mjs";
import { LAYER_SIZE_FIELDS } from "../layerSizeFields";
import { BASE_STATE } from "../state/editorStateModel";
import { createDefaultLayer, createOverlayLayer, createStickerLayer } from "../textState";
import { photoOf } from "./commands";
import { componentFromBuiltin } from "./components";
import { createEditHistory } from "./editHistory";
import { placedOf } from "./frameCommands";
import { basisKeyOf, shownBasisOf } from "./shownBasis";
import { shownView } from "./testing/shownView";
import { EXIF, envOf } from "./testing/todaysFrame";

// 2000×1000, cropped to 1200×600: the composed output with these margins is
// 1200 + 0.4 × 600 = 1440 px wide, so a stored size is 2000 / 1440 as big there.
const PHOTO = { w: 2000, h: 1000 };
const crop = { x: 0.2, y: 0.2, width: 0.6, height: 0.6 };
const pad = { top: 0.1, right: 0.2, bottom: 0.1, left: 0.2 };
const K = 2000 / 1440;
const on = (c, p, more) => shownView({ s1: PHOTO, crop: c, pad: p, ...more });

const text = {
  id: "t", type: "text", text: "Tokyo", x: 0.5, y: 0.5, tracking: 0.05, opacity: 90,
  fontSize: 100, strokeWidth: 2, shadowX: 3, shadowY: 4, shadowBlur: 8, glow: true, glowBlur: 24, glowIntensity: 2,
};
const sticker = {
  id: "s", type: "sticker", x: 0.4, y: 0.6, scale: 0.2, outlineWidth: 6, opacity: 100,
  shadowX: 1, shadowY: 8, shadowBlur: 20, glow: true, glowBlur: 30,
};
const overlay = { id: "o", type: "overlay", mode: "solid", opacity: 40 };

// Every number the same to `digits` of its size; the rest the same.
function expectSame(actual, expected, tolerance = 1e-12) {
  expect(Object.keys(actual).sort()).toEqual(Object.keys(expected).sort());
  for (const [key, value] of Object.entries(expected)) {
    if (typeof value === "number") expect(Math.abs(actual[key] - value), key).toBeLessThanOrEqual(tolerance * Math.max(1, Math.abs(value)));
    else expect(actual[key], key).toEqual(value);
  }
}

describe("a layer's sizes against the output it is laid out on", () => {
  it("a margin and a crop rescale every size together, the glow and a sticker's shadow too", () => {
    const [t, s, o] = on(crop, pad).toDisplay([text, sticker, overlay]);
    for (const field of LAYER_SIZE_FIELDS.text) expect(t[field], field).toBeCloseTo(text[field] * K, 9);
    for (const field of LAYER_SIZE_FIELDS.sticker) expect(s[field], field).toBeCloseTo(sticker[field] * K, 9);
    expect(s.scale).toBeCloseTo(sticker.scale * K, 9);
    // Nothing else is a size: not a share of the font size, not the outline
    // (in pixels of the sticker's picture).
    expect(t).toMatchObject({ tracking: 0.05, opacity: 90, glowIntensity: 2, text: "Tokyo" });
    expect(s).toMatchObject({ outlineWidth: 6, opacity: 100 });
    expect(s).not.toHaveProperty("fontSize");
    expect(o).toEqual(overlay);
  });

  it("what the panels edit comes back to storage as it was", () => {
    const view = on(crop, pad);
    const back = view.fromDisplay(view.toDisplay([text, sticker, overlay]));
    [text, sticker].forEach((layer, i) => {
      for (const [key, value] of Object.entries(layer)) {
        if (typeof value === "number") expect(back[i][key], key).toBeCloseTo(value, 9);
        else expect(back[i][key], key).toBe(value);
      }
    });
    expect(back[2]).toEqual(overlay);
  });

  it("without margins or a crop the output is the photo: layers stay as they are", () => {
    for (const c of [null, { x: 0, y: 0, width: 1, height: 1 }]) {
      const [t, s] = on(c, null).toDisplay([text, sticker]);
      expect(t).toEqual(text);
      expect(s).toEqual(sticker);
    }
  });

  it("without margins the output is the crop: sizes are against its width, places within it, there and back", () => {
    const view = on(crop, null);
    const [t, s, o] = view.toDisplay([text, sticker, overlay]);
    for (const field of LAYER_SIZE_FIELDS.text) expect(t[field], field).toBeCloseTo(text[field] / 0.6, 9);
    for (const field of LAYER_SIZE_FIELDS.sticker) expect(s[field], field).toBeCloseTo(sticker[field] / 0.6, 9);
    expect(s.scale).toBeCloseTo(sticker.scale / 0.6, 9);
    // (0.5, 0.5) and (0.4, 0.6) of the photo, in a crop from (0.2, 0.2).
    expect([t.x, t.y]).toEqual([expect.closeTo(0.5, 9), expect.closeTo(0.5, 9)]);
    expect([s.x, s.y]).toEqual([expect.closeTo(1 / 3, 9), expect.closeTo(2 / 3, 9)]);
    expect(o).toEqual(overlay);
    const back = view.fromDisplay([t, s, o]);
    [text, sticker].forEach((layer, i) => {
      for (const [key, value] of Object.entries(layer)) {
        if (typeof value === "number") expect(back[i][key], key).toBeCloseTo(value, 9);
        else expect(back[i][key], key).toBe(value);
      }
    });
  });

  it("a layer off the crop is off the output", () => {
    const [left, below] = on(crop, null).toDisplay([{ ...text, x: 0.1 }, { ...text, y: 0.9 }]);
    expect(left.x).toBeLessThan(0);
    expect(below.y).toBeGreaterThan(1);
  });

  it("without margins a layer has its place and its size against the crop", () => {
    const [t] = on({ x: 0.2, y: 0, width: 0.5, height: 1 }, null).toDisplay([text]);
    expect(t.x).toBeCloseTo(0.6, 9);
    expect(t.fontSize).toBeCloseTo(200, 9);
  });

  it("k is what every size is multiplied by", () => {
    for (const [c, p] of [[null, null], [crop, null], [null, pad], [crop, pad]]) {
      const view = on(c, p);
      const [t] = view.toDisplay([text]);
      expect(view.k).toBeCloseTo(t.fontSize / text.fontSize, 9);
    }
    expect(on(crop, pad).k).toBeCloseTo(K, 9);
    expect(on({ x: 0, y: 0, width: 0.5, height: 1 }, null).k).toBe(2);
  });

  it("k is the same where a layer of one size is shown at the same, another where at another", () => {
    const half = { x: 0, y: 0, width: 0.5, height: 1 };
    const k = on(half, pad).k;
    expect(on({ ...half, x: 0.3 }, { ...pad }).k).toBeCloseTo(k, 12); // panned
    // Cropped, and with a margin at the side.
    const others = [[crop, pad], [half, null], [null, null]].map(([c, p]) => on(c, p).k);
    expect(new Set([k, ...others]).size).toBe(1 + others.length);
    // The whole of a photo that is turned is shown at the same scale.
    expect(on(null, null, { quarterTurns: 1 }).k).toBe(on(null, null).k);
  });

  it("a layer without a glow radius gets the one it is drawn with", () => {
    const { glowBlur: _t, ...bareText } = text;
    const { glowBlur: _s, shadowBlur: _b, scale: _c, ...bareSticker } = sticker;
    const [t, s] = on(crop, pad).toDisplay([bareText, bareSticker]);
    expect(t.glowBlur).toBeCloseTo(24 * K, 9);
    expect(s.glowBlur).toBeCloseTo(24 * K, 9);
    expect(s.shadowBlur).toBe(0);
    expect(s.scale).toBeCloseTo(0.4 * K, 9);
  });

  it("is today's conversion's on the preview's pixels, which are the photo's here", () => {
    // imageMath's displayScale, on a preview of the photo's own size: the photo's width
    // over the output's, the crop and its margins in the crop's short edge.
    for (const [c, p] of [[crop, pad], [{ x: 0.1, y: 0.3, width: 0.3, height: 0.5 }, { top: 0, right: 0.5, bottom: 0.3, left: 0 }]]) {
      const [w, h] = [c.width * PHOTO.w, c.height * PHOTO.h];
      expect(on(c, p).k).toBeCloseTo(PHOTO.w / (w + (p.left + p.right) * Math.min(w, h)), 12);
    }
  });
});

describe("layers in the basis they are stored in", () => {
  it("come back as the array they are, no conversion", () => {
    const layers = [text, sticker, overlay];
    // The last box is the whole photo as the crop tool has it after a resize.
    for (const c of [null, { x: 0, y: 0, width: 1, height: 1 }, { x: 2e-16, y: -1e-13, width: 1 - 1e-12, height: 1 }]) {
      for (const p of [null, {}, { top: 0, right: 0, bottom: 0, left: 0 }]) {
        const view = on(c, p);
        expect(view.toDisplay(layers)).toBe(layers);
        expect(view.fromDisplay(layers)).toBe(layers);
        expect(view.k).toBe(1);
      }
    }
  });

  it("a crop is a basis of its own, however small", () => {
    const [t] = on({ x: 0, y: 0, width: 1 - 1e-6, height: 1 }, null).toDisplay([text]);
    expect(t).not.toBe(text);
    expect(t.fontSize).toBeGreaterThan(text.fontSize);
  });

  it("a margin too small to see is a basis of its own", () => {
    const [t] = on(null, { left: 1e-6 }).toDisplay([text]);
    expect(t).not.toBe(text);
    expect(t.x).not.toBe(text.x);
  });

  it("on an artboard the photo does not hug, as they are", () => {
    const layers = [text, sticker];
    const view = shownBasisOf({ geometry: geometryFromLegacy({ normalizedCrop: crop }), s1: PHOTO, layout: { size: { w: 1, h: 1 }, photo: null } });
    expect(view.toDisplay(layers)).toBe(layers);
    expect(view.fromDisplay(layers)).toBe(layers);
    expect(view.k).toBe(1);
  });
});

describe("a wash", () => {
  it("stays the whole photo's across a crop and margins", () => {
    const wash = createOverlayLayer();
    const c = { x: 0.2, y: 0.1, width: 0.6, height: 0.75 };
    for (const p of [{ top: 0.1, right: 0.2, bottom: 0.15, left: 0.05 }, null]) {
      const view = shownView({ s1: { w: 1600, h: 900 }, crop: c, pad: p });
      expect(view.toDisplay([wash])).toEqual([wash]);
      expect(view.fromDisplay([wash])).toEqual([wash]);
    }
  });
});

describe("there and back", () => {
  const layers = [
    createDefaultLayer({ id: "a", text: "a", x: 0.31, y: 0.62, fontSize: 72, strokeWidth: 3, shadowX: 2.5, glowBlur: 11 }),
    { ...createStickerLayer({ stickerPath: "data:x", naturalWidth: 900, naturalHeight: 300 }, { x: 0.8, y: 0.15, scale: 0.27, shadowBlur: 9 }), id: "b" },
    createDefaultLayer({ id: "c", text: "c", x: -0.2, y: 1.3, fontSize: 18 }),
  ];
  // Each way up, mirrored or not; straightened either way; cropped or not; with margins, and
  // with those of a camera's body (wider at one side); a photo of either shape.
  const cases = [];
  for (const s1 of [{ w: 6000, h: 4000 }, { w: 4000, h: 6000 }]) {
    for (let quarterTurns = 0; quarterTurns < 4; quarterTurns += 1) {
      for (const flipX of [false, true]) {
        for (const freeAngle of [0, 7, -12.5]) {
          for (const c of [null, { cx: 0.42, cy: 0.57, w: 0.5, h: 0.35 }]) {
            for (const p of [null, { top: 0.1, right: 0.05, bottom: 0.3, left: 0.6 }]) cases.push({ s1, quarterTurns, flipX, freeAngle, crop: c, pad: p });
          }
        }
      }
    }
  }

  it("is where it was, to the last digits, however the photo is turned, cropped and in margins", () => {
    for (const of of cases) {
      const view = shownView(of);
      const back = view.fromDisplay(view.toDisplay(layers));
      layers.forEach((layer, i) => expectSame(back[i], { ...layer, ...(view.k === 1 ? null : backSized(layer, back[i])) }));
    }
  });

  // A layer that had a size of no field of its own has it there and back.
  function backSized(layer, back) {
    return Object.fromEntries(Object.keys(back).filter((key) => !(key in layer)).map((key) => [key, back[key]]));
  }

  it("has the middle of what the crop keeps as a layer's place is stored, shown in the middle of the photo's box", () => {
    for (const of of cases) {
      const view = shownView(of);
      const geometry = geometryFromLegacy({ ...of, normalizedCrop: of.crop });
      expect(view.contentCentre).toEqual({ x: geometry.crop.cx, y: geometry.crop.cy });
      const [middle] = view.toDisplay([{ ...layers[0], ...view.contentCentre }]);
      // The photo's box in its short edges, the margins around it.
      const { s3 } = makeFrames(geometry, { s1: of.s1 });
      const [w, h] = [s3.w, s3.h].map((side) => side / Math.min(s3.w, s3.h));
      const p = { top: 0, right: 0, bottom: 0, left: 0, ...of.pad };
      expect(middle.x).toBeCloseTo((p.left + w / 2) / (p.left + w + p.right), 12);
      expect(middle.y).toBeCloseTo((p.top + h / 2) / (p.top + h + p.bottom), 12);
    }
  });
});

describe("what is shown of the same numbers", () => {
  it("is the same way for the same numbers, and the same layer for the same one", () => {
    const view = on(crop, pad);
    expect(on({ ...crop }, { ...pad })).toBe(view);
    const shown = view.toDisplay([text, sticker]);
    expect(view.toDisplay([text, sticker])).toEqual(shown);
    expect(view.toDisplay([sticker])[0]).toBe(shown[1]);
    // A drag of one: the others are what they were.
    const moved = { ...text, x: 0.55 };
    const [t, s] = view.toDisplay([moved, sticker]);
    expect(s).toBe(shown[1]);
    expect(t).not.toBe(shown[0]);
    expect(t.x).not.toBe(shown[0].x);
  });

  it("is another for another crop, panned or not, straightened or not", () => {
    const keys = [
      on(crop, pad), on({ ...crop, x: 0.25 }, pad), on({ ...crop, width: 0.5 }, pad), on(crop, { ...pad, left: 0.3 }),
      on(crop, pad, { freeAngle: 3 }), on(crop, pad, { quarterTurns: 2 }),
    ].map(({ key }) => key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  // The artboard as large, the photo elsewhere on it: its box's corner is in the key.
  it("is another where the margins go from one side to the other, the artboard as large", () => {
    const left = on(crop, { top: 0.1, right: 0.1, bottom: 0.1, left: 0.3 });
    const right = on(crop, { top: 0.1, right: 0.3, bottom: 0.1, left: 0.1 });
    expect(right).not.toBe(left);
    expect(right.key).not.toBe(left.key);
    expect(right.toDisplay([text])[0].x).not.toBeCloseTo(left.toDisplay([text])[0].x, 6);
  });
});

describe("the stored numbers' own basis (basisKeyOf)", () => {
  const S1 = { w: 6000, h: 4000 };
  const key = (state) => basisKeyOf(geometryFromLegacy(state), S1);

  it("is the same for any crop of a photo that is not straightened", () => {
    expect(key({ crop: { cx: 0.3, cy: 0.6, w: 0.4, h: 0.5 } })).toBe(key({}));
  });

  it("is another for another turn, mirror, angle, and centre the photo turns about", () => {
    const keys = [
      key({}), key({ quarterTurns: 1 }), key({ flipX: true }), key({ freeAngle: 4 }),
      key({ freeAngle: 4, crop: { cx: 0.4, cy: 0.5, w: 0.5, h: 0.5 } }),
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });
});

// The documents of the editor's history: a text and a sticker attached to a photo that is
// turned, cropped and in margins, one of the user's on its artboard; a template's elements
// on a photo that is straightened.
function opened() {
  let view = { zoom: 1 };
  const env = { ...envOf(EXIF["Canon R5"]), version: 1 };
  const history = createEditHistory({ get: () => view, set: (next) => { view = next; } }, { env: () => env });
  history.setPhoto({ s1: { w: 6000, h: 4000 }, source: { assetId: 1, path: "/photo.jpg" } });
  history.setBaseline(BASE_STATE);
  history.record(BASE_STATE);
  return history;
}
const EDITS = {
  turned() {
    const history = opened();
    history.record({
      ...BASE_STATE, quarterTurns: 1, flipX: true, crop: { cx: 0.45, cy: 0.55, w: 0.7, h: 0.6 },
      canvas: { ...BASE_STATE.canvas, pad: { top: 0.04, right: 0.08, bottom: 0.2, left: 0.06 } },
    });
    const sticker = createStickerLayer({ stickerPath: "data:cat", naturalWidth: 900, naturalHeight: 300 }, { id: "cat", x: 0.6, y: 0.7, scale: 0.15 });
    history.commitLayers([...history.layers, createDefaultLayer({ id: "words", text: "words", x: 0.4, y: 0.3, fontSize: 36 }), sticker]);
    history.commitLayers([...history.layers, createDefaultLayer({ id: "mine", text: "Mine", x: 0.5, y: 0.886, fontSize: 20 })], { onBoard: ["mine"] });
    return history;
  },
  straightened() {
    const history = opened();
    history.record({ ...BASE_STATE, freeAngle: -6, crop: { cx: 0.48, cy: 0.52, w: 0.8, h: 0.75 } });
    history.applyTemplate(componentFromBuiltin({ id: "bar-id" }), { exif: EXIF["Canon R5"] });
    history.commitLayers([...history.layers, createDefaultLayer({ id: "note", text: "Note", x: 0.3, y: 0.4, fontSize: 28 })]);
    return history;
  },
};
const viewOf = (history, doc = history.live.doc) => shownBasisOf({
  geometry: photoOf(doc).geometry, s1: history.live.transition.s1, layout: history.layoutOf(doc),
});

describe("on a document", () => {
  it.each(Object.keys(EDITS))("%s: each layer is shown where the layout has it on the artboard", (name) => {
    const history = EDITS[name]();
    const { doc } = history.live;
    const layout = history.layoutOf(doc);
    const shown = new Map(viewOf(history).toDisplay(history.layers).map((layer) => [layer.id, layer]));
    // Not by way of the stored numbers: an attached node by its anchor on the photo, a node
    // on the artboard by the middle of its box.
    const fromS1n = affine.invert(layout.photo.toS1n);
    const where = new Map([
      ...photoOf(doc).children.map((node) => [node.id, affine.apply(fromS1n, [node.anchor.u, node.anchor.v])]),
      ...Object.entries(layout.boxes).filter(([id]) => shown.has(id) && !photoOf(doc).children.some((node) => node.id === id))
        .map(([id, { matrix }]) => [id, affine.apply(matrix, [0.5, 0.5])]),
    ]);
    expect(where.size).toBeGreaterThanOrEqual(3);
    for (const [id, [x, y]] of where) {
      expect(Math.abs(shown.get(id).x - x / layout.size.w), id).toBeLessThan(1e-12);
      expect(Math.abs(shown.get(id).y - y / layout.size.h), id).toBeLessThan(1e-12);
    }
  });

  it("a text dragged off the photo into a margin is shown as it was put there, the artboard's now", () => {
    const history = EDITS.turned();
    const view = viewOf(history);
    const [before] = view.toDisplay([history.layers.find((layer) => layer.id === "words")]);
    const to = { x: 0.37, y: 0.95 };
    const stored = view.fromDisplay([{ ...before, ...to }])[0];
    history.commitLayers(history.layers.map((layer) => (layer.id === "words" ? { ...layer, x: stored.x, y: stored.y } : layer)));
    expect(placedOf(history.live.doc).some((node) => node.id === "words")).toBe(true);
    const [after] = viewOf(history).toDisplay([history.layers.find((layer) => layer.id === "words")]);
    for (const field of ["x", "y"]) expect(Math.abs(after[field] - to[field]), field).toBeLessThan(1e-9);
    for (const field of ["fontSize", "strokeWidth", "glowBlur"]) expect(after[field], field).toBeCloseTo(before[field], 9);
  });
});
