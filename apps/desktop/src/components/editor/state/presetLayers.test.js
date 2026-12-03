import { describe, expect, it } from "vitest";
import { builtinCanvas, builtinPresetLayers, userPresetLayers } from "./presetLayers";
import { createDefaultLayer, createStickerLayer } from "../textState";
import { FRAME_TEMPLATES } from "../frameTemplates";
import { withMockupFor } from "../render/mockupRender";
// What generatePresetLayers made of these, recorded from it before its layer
// building was moved here: buildFrameLayers' output in, the layers just before
// they are placed out (a layer as what it has besides its type's defaults).
import recorded from "./fixtures/presetLayers.json";

// The DOM's measure when they were recorded, wider than the canvas's that
// buildFrameLayers used: 0.53 em a character and the tracking.
const measure = (text, { fontPx, tracking }) => [...text].length * (fontPx * 0.53 + (tracking || 0) * fontPx);

const defaultsOf = (layer) => {
  const { id: _id, ...rest } = layer.type === "text" ? createDefaultLayer({}) : layer.type === "sticker" ? createStickerLayer({}) : {};
  return rest;
};
const whole = (layers) => layers.map((layer) => ({ ...defaultsOf(layer), ...layer }));
const withoutId = (layers) => layers.map(({ id: _id, ...layer }) => layer);
// Every number to 12 digits, the rest exactly.
const close = (value) => {
  if (typeof value === "number") return Number.isInteger(value) ? value : expect.closeTo(value, 12);
  if (Array.isArray(value)) return value.map(close);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, close(v)]));
  return value;
};

const caseOf = (name) => {
  const found = recorded.builtin.find((c) => c.name === name);
  return { ...found, images: new Map(Object.entries(found.images)), short: Math.min(found.photo.width, found.photo.height) };
};
const layersOf = (c, tpl = c.template) => builtinPresetLayers({ built: c.built, tpl, g: c.g, measure, images: c.images, label: c.label });

describe("a built-in template's canvas and layers", () => {
  for (const { name } of recorded.builtin) {
    it(`as recorded: ${name}`, () => {
      const c = caseOf(name);
      expect(builtinCanvas(c.template, c.g, c.short)).toEqual(close(c.canvas));
      const { layers, stickerImages } = layersOf(c);
      expect(withoutId(layers)).toEqual(close(whole(c.layers)));
      expect([...stickerImages.keys()]).toEqual(c.stickers);
    });
  }

  it("a text's side of the canvas is the template's, whatever the DOM measures", () => {
    const c = caseOf("bar-full, landscape");
    for (const scale of [1, 1.4]) {
      const wider = (text, font) => measure(text, font) * scale;
      const { layers } = builtinPresetLayers({ built: c.built, tpl: c.template, g: c.g, measure: wider, images: c.images, label: c.label });
      const half = (layer) => wider(layer.text, { fontPx: (layer.fontSize * c.g.outW) / 1920, tracking: layer.tracking }) / c.g.outW / 2;
      const [model, lens, , exif] = layers;
      // Both lines start 5% of the layout reference in; the EXIF row ends there.
      const inset = (0.05 * c.g.wref) / c.g.outW;
      expect(model.x - half(model)).toBeCloseTo(inset, 12);
      expect(lens.x - half(lens)).toBeCloseTo(inset, 12);
      expect(exif.x + half(exif)).toBeCloseTo(1 - inset, 12);
    }
    const centred = caseOf("margin-logo, portrait");
    expect(layersOf(centred).layers.map((l) => l.x)).toEqual([0.5, 0.5]);
  });

  it("an edge's text is measured in its own font, and a turned logo stays turned", () => {
    // The recorded edge lines are all in the same plain Outfit and their logos
    // upright; mag-cover's lines are lighter and spaced, a side strip's
    // wordmark is turned.
    const c = caseOf("bar-full, landscape");
    const own = { fontFamily: "Playfair Display", fontWeight: 700, italic: true, tracking: 0.05 };
    const built = c.built.map((l) => (l.type === "text" ? { ...l, ...own } : { ...l, rotation: 90 }));
    const fonts = [];
    const { layers } = builtinPresetLayers({
      built, tpl: c.template, g: c.g, images: c.images, label: c.label,
      measure: (text, font) => { fonts.push(font); return measure(text, font); },
    });
    expect(fonts).toHaveLength(3);
    for (const font of fonts) expect(font).toMatchObject({ family: "Playfair Display", weight: 700, italic: true, tracking: 0.05 });
    expect(layers.filter((l) => l.type === "sticker").map((l) => l.rotation)).toEqual([90]);
  });

  it("a logo with no picture is left out, the rest keep their elements", () => {
    const c = caseOf("bar-full, a logo with no pixels");
    for (const images of [c.images, new Map()]) {
      const { layers, stickerImages } = builtinPresetLayers({ built: c.built, tpl: c.template, g: c.g, measure, images, label: c.label });
      expect(layers.map((l) => l.tokenSource)).toEqual([
        { content: "{camera_model}" }, { content: "{lens_model}" },
        { exif: { fields: ["focal", "aperture", "shutter", "iso"], labeled: false } },
      ]);
      expect(stickerImages.size).toBe(0);
    }
  });

  it("a layer carries the key of the element it came from", () => {
    const keysOf = (name) => {
      const c = caseOf(name);
      const { elements } = FRAME_TEMPLATES.find((t) => t.id === c.template.id);
      return layersOf(c, { ...c.template, elements }).layers.map((l) => [l.presetKey, l.type]);
    };
    expect(keysOf("bar-full, landscape")).toEqual([["model", "text"], ["lens", "text"], ["logo", "sticker"], ["exif", "text"]]);
    expect(keysOf("overlay-stack, landscape")).toEqual([["logo", "sticker"], ["model", "text"], ["exif", "text"]]);
    // With the logo left out the row after it is still the row.
    expect(keysOf("bar-full, a logo with no pixels")).toEqual([["model", "text"], ["lens", "text"], ["exif", "text"]]);
    expect(keysOf("camera-screen, landscape")).toEqual([["model", "text"], ["exif", "text"]]);
  });

  it("an element that gave no layer takes no other's key with it", () => {
    // A camera with a fixed lens: buildFrameLayers leaves the lens line out, so
    // a layer's place among what it built is no longer its element's.
    const c = caseOf("bar-full, landscape");
    const { elements } = FRAME_TEMPLATES.find((t) => t.id === c.template.id);
    const lens = elements.findIndex((el) => el.key === "lens");
    const built = c.built.filter((l) => l.ei !== lens);
    expect(built.some((l, at) => l.ei !== at)).toBe(true);
    const { layers } = builtinPresetLayers({ built, tpl: { ...c.template, elements }, g: c.g, measure, images: c.images, label: c.label });
    expect(layers).toMatchObject([
      { type: "text", presetKey: "model", tokenSource: { content: "{camera_model}" } },
      { type: "sticker", presetKey: "logo", logoRef: { variant: "symbol" } },
      { type: "text", presetKey: "exif", tokenSource: { exif: { fields: ["focal", "aperture", "shutter", "iso"] } } },
    ]);
  });

  it("and is the same one when a camera that isn't the photo's leaves the model out", () => {
    const tpl = FRAME_TEMPLATES.find((t) => t.id === "camera-screen");
    const ready = withMockupFor(tpl, { make: "Apple", camera_model: "iPhone 16 Pro" }, 2200, 1467);
    expect(ready.elements.map((el) => el.key)).toEqual(["exif"]);
    // buildFrameLayers counts the elements it was given.
    const c = caseOf("camera-screen, landscape");
    const built = [{ ...c.built[1], ei: 0 }];
    const [row] = builtinPresetLayers({ built, tpl: ready, g: c.g, measure, images: c.images, label: null }).layers;
    expect(row).toMatchObject({ presetKey: "exif", tokenSource: { exif: { fields: ["focal", "aperture", "shutter", "iso"] } } });
  });

  it("the margins go to the photo's short edge; a ratio widens only what they are laid out in", () => {
    const c = caseOf("blur-story (9:16), landscape");
    const { pad, layoutPad, aspect, photo } = builtinCanvas(c.template, c.g, c.short);
    // 4.5% of the layout reference, 1.5 short edges.
    for (const edge of ["top", "right", "bottom", "left"]) expect(pad[edge]).toBeCloseTo(0.045 * 1.5, 12);
    expect(layoutPad.left).toBeCloseTo(pad.left, 12);
    expect(layoutPad.top).toBeGreaterThan(0.9);
    expect(layoutPad.top).toBe(layoutPad.bottom);
    expect(aspect).toBe("9:16");
    expect(photo).toEqual({ radius: 12, shadow: 50 });
  });

  it("a background made of the photo is the template's own, not read as a flat colour", () => {
    const g = { wref: 3000, padPx: { top: 0, right: 0, bottom: 0, left: 0 } };
    const bgOf = (id) => builtinCanvas(FRAME_TEMPLATES.find((t) => t.id === id), g, 2000).bg;
    expect(bgOf("palette-card")).toEqual({ mode: "palette" });
    expect(bgOf("palette-45")).toEqual({ mode: "palette" });
    expect(bgOf("blur-story")).toEqual({ mode: "blur", blur: 70 });
  });

  it("no ratio and no photo style in the template is undefined: the editor keeps its own", () => {
    const g = { wref: 3000, padPx: { top: 0, right: 0, bottom: 0, left: 0 } };
    const canvas = (more) => builtinCanvas({ canvas: { pad: {}, ...more } }, g, 2000);
    expect(canvas({}).aspect).toBeUndefined();
    expect(canvas({}).photo).toBeUndefined();
    expect(canvas({ aspect: null, photo: null })).toMatchObject({ aspect: null, photo: null });
    expect(canvas({})).toMatchObject({ bg: { color: "#ffffff" }, scrim: null, mockup: null });
  });
});

describe("a user template's layers", () => {
  it("as recorded: a wash, texts, this camera's logo, a library sticker, a logo of mine", () => {
    const { given, label, layers } = recorded.user;
    expect(withoutId(userPresetLayers(given, { label }))).toEqual(close(whole(layers)));
  });

  it("keep the key of their place in the template, the wash too", () => {
    const keyed = recorded.user.given.map((l, i) => ({ ...l, presetKey: `l${i}` }));
    const layers = userPresetLayers(keyed, { label: "Sony" });
    expect(layers.map((l) => [l.presetKey, l.type])).toEqual([
      ["l0", "overlay"], ["l1", "text"], ["l2", "text"], ["l3", "sticker"], ["l4", "sticker"], ["l5", "sticker"],
    ]);
  });

  it("a camera logo is named after this photo's camera, the other stickers as they were saved", () => {
    const { given } = recorded.user;
    const names = userPresetLayers(given, { label: "Leica" }).filter((l) => l.type === "sticker").map((l) => l.sourceLabel);
    expect(names).toEqual(["Leica", "Star", "Me"]);
  });
});
