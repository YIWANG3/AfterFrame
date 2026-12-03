import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import logos from "../../../../frame-logos/logos.json";
import fixture from "../../../../shared/fixtures/edit-document.json";
import { createGroup, createImageLayer, createInstance, createTextLayer, normalizeDoc, validateDoc } from "../../../../shared/editDocument.mjs";
import { affine, d4FromLegacy, d4SwapsAxes, geometryFromLegacy, makeFrames, rasterize } from "../../../../shared/editGeometry.mjs";
import { FRAME_TEMPLATES } from "../frameTemplates";
import { layersFromTemplate, outputGeometry, templateFromLayers } from "../frameUserTemplates";
import { resolveCanvasPad } from "../imageMath";
import { layerSize, sizeFieldsOf } from "../layerSizeFields";
import { mockupById } from "../mockups";
import { buildLogoRegistry } from "../render/frameLogos";
import { buildFrameLayers, collectLogoNeeds, geometry, onPhotoPixels } from "../render/frameRender";
import { mockupBodyPad, mockupLayout, mockupOutputScale } from "../render/mockupLayout";
import { withMockupFor } from "../render/mockupRender";
import { placeOnPhoto } from "../state/placeOnPhoto";
import { builtinCanvas, builtinPresetLayers, userPresetLayers } from "../state/presetLayers";
import { createDefaultLayer, createOverlayLayer, createStickerLayer } from "../textState";
import { componentFromBuiltin, componentFromUserTemplate, componentId } from "./components";
import { layoutKey, needsResources, resolveArtboard, resolveInstance } from "./layout";
import { legacyFromAttached } from "./legacyLayers";
import { PHOTO_ID, photoDoc } from "./photoDoc";

const registry = buildLogoRegistry(logos);

// A text's width: the same for the canvas buildFrameLayers measures on and for
// the DOM, 0.53 em a character and the tracking.
const measure = (text, { fontPx, tracking }) => [...(text || " ")].length * (fontPx * 0.53 + (tracking || 0) * fontPx);
beforeAll(() => {
  const ctx = {
    font: "", letterSpacing: "0px",
    measureText(text) {
      const fontPx = Number(/([\d.e+]+)px/.exec(this.font)[1]);
      return { width: measure(text, { fontPx, tracking: parseFloat(this.letterSpacing) / fontPx }) };
    },
  };
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => ctx }) });
});
afterAll(() => vi.unstubAllGlobals());

// ── Photos ───────────────────────────────────────────────────────────────────

const EXIF = {
  "Canon R5": { make: "Canon", camera_model: "Canon EOS R5", lens_model: "RF50mm F1.2 L USM", focal_length: 50, aperture: 1.2, shutter_speed: 0.002, iso: 100, capture_time: "2026-03-01T10:00:00" },
  "Sony α7C II": { make: "SONY", camera_model: "ILCE-7CM2", camera_label: "α7C II", lens_model: "FE 35mm F1.8", focal_length: 35, aperture: 1.8, shutter_speed: 0.01, iso: 640, capture_time: "2026-05-02T20:30:00" },
  "Ricoh GR": { make: "RICOH IMAGING COMPANY, LTD.", camera_model: "RICOH GR III", focal_length: 18.3, aperture: 2.8, shutter_speed: 0.004, iso: 200 },
  "Luna Ultra": { make: "Arashi Vision", camera_model: "Insta360 Luna Ultra", lens_model: "Main", focal_length: 6, aperture: 1.8, iso: 50 },
  iPhone: { make: "Apple", camera_model: "iPhone 15 Pro", lens_model: "iPhone 15 Pro back triple camera 6.765mm f/1.78", focal_length: 6.8, aperture: 1.8, shutter_speed: 0.008, iso: 80 },
  none: {},
};
const PROFILE = { author: "Y. Wang" };
const LABEL = "The camera's logo";

const logoFake = (variant) => ({ naturalWidth: Math.round((variant.aspect || 1) * 400), naturalHeight: 400 });
const logoOfNeed = (need) => ({ src: `data:logo,${need.key ?? `${need.id},${need.color}`}`, ...(need.variant ? logoFake(need.variant) : { naturalWidth: 300, naturalHeight: 100 }) });
const envOf = (exif, more) => ({
  exif: { s1: exif }, profile: PROFILE, registry, measure, logoImage: logoOfNeed, label: { s1: LABEL }, ...more,
});

// ── The document of a photo in a template ────────────────────────────────────

const fillOf = (bg) => (bg?.mode ? { kind: "derived", from: PHOTO_ID, mode: bg.mode } : { kind: "solid", color: bg?.color ?? "#ffffff" });

function framed({ s1, geometry: geom, component, canvas, instance = {}, photo = {}, children = [] }) {
  const doc = photoDoc({
    s1,
    photo: { geometry: geom, ...photo },
    artboard: {
      fill: fillOf(canvas.bg),
      children: [
        createInstance({ id: "frame", component: componentId(component.def), slots: { photo: PHOTO_ID }, params: canvas.mockup ? { mockup: canvas.mockup } : {}, ...instance }),
        ...children,
      ],
    },
    size: { pad: canvas.pad, aspect: canvas.aspect ?? null, target: canvas.mockup ? "frame" : PHOTO_ID },
  });
  return { ...doc, components: { [componentId(component.def)]: component } };
}

// ── What the editor makes of it today ────────────────────────────────────────

const ADJUST = { text: 1, margin: 1 };

// generatePresetLayers (state/useFrameTool.js), without loading anything. `view`:
// the turned photo { width, height } and the crop on it.
function todaysBuiltin(tpl, { view, base, exif, luminance, logoImage }) {
  const ready = withMockupFor(tpl, exif, base.width, base.height);
  const g = geometry(base, ready, ADJUST);
  const isOverlay = onPhotoPixels(ready);
  const images = new Map(collectLogoNeeds(ready, exif, registry, g, null).map((need) => [need.key, logoImage(need)]));
  const samples = [];
  const ctx = luminance == null ? null : {
    canvas: { width: g.outW, height: g.outH },
    getImageData(x, y, w, h) {
      samples.push({ x, y, w, h });
      return { data: new Uint8ClampedArray(64).fill(Math.round(luminance * 255)) };
    },
  };
  const built = buildFrameLayers(ctx, {
    template: ready, exif, profile: PROFILE, geom: g, adjust: ADJUST, factor: g.wref / g.outW, registry, logoImages: images, logoColor: null, isOverlay,
  });
  const { layers } = builtinPresetLayers({ built, tpl: ready, g, measure, images, label: LABEL });
  const canvas = builtinCanvas(ready, g, Math.min(base.width, base.height));
  const scrim = canvas.scrim ? [createOverlayLayer({ ...canvas.scrim, fromPreset: true, presetKey: "scrim" })] : [];
  return { canvas, isOverlay, samples, layers: [...scrim, ...placeOnPhoto(layers, view, view.crop, canvas.layoutPad)] };
}

// ── Holding one against the other ────────────────────────────────────────────

// A v1 layer of a frame on the photo `view`, in the artboard's lengths.
function inR(layer, { view, pad }) {
  const { id: _id, type, x, y, scale, fromPreset: _preset, presetId: _tpl, presetKey, zPosition: _z, sourceLabel, ...rest } = layer;
  if (type === "overlay") return { type, element: presetKey, ...rest };
  const crop = view.crop ?? { x: 0, y: 0, width: 1, height: 1 };
  const short = Math.min(crop.width * view.width, crop.height * view.height);
  const k = view.width / short;
  return {
    ...rest, type, element: presetKey,
    x: (x - crop.x) * k + pad.left,
    y: ((y - crop.y) * view.height) / short + pad.top,
    ...Object.fromEntries(sizeFieldsOf(layer).map((field) => [field, layerSize(layer, field) * k])),
    ...(type === "sticker" ? { width: scale * k, name: sourceLabel } : null),
  };
}

// A resolved node the same way; one that is on the photo as the layer it would be.
function nodeInR(node, { layout, frames, view }) {
  if (node.type === "shape") {
    const { type: _t, shape, id: _id, name: _name, visible, locked, blend, rotation, element, ...wash } = node;
    expect({ shape, visible, locked, blend, rotation, box: layout.boxes[node.id].quad[0] }).toEqual({
      shape: "wash", visible: true, locked: false, blend: "normal", rotation: 0, box: [layout.photo.box.x, layout.photo.box.y].map((v) => expect.closeTo(v, 9)),
    });
    return { type: "overlay", element, ...wash };
  }
  if (node.anchor) {
    const { src: stickerPath, element: presetKey, ...layer } = legacyFromAttached(node, frames);
    return inR({ ...layer, presetKey, ...(stickerPath ? { stickerPath } : null) }, { view, pad: layout.pad });
  }
  const [x, y] = affine.apply(layout.boxes[node.id].matrix, [0.5, 0.5]);
  const {
    type, id: _id, element, place: _place, name, visible: _v, locked: _l, blend: _b, bind, autoColor: _auto,
    source, tint, natural, src, height, sourceVersions: _sv, geometry: _g, fit: _f, process: _p, adjustments: _a, masks: _m, style: _s, children: _c, ...style
  } = node;
  const { from: _from, resolved: _resolved, ...tokenSource } = bind ?? {};
  if (type === "text") return { ...style, type, element, x, y, ...(bind ? { tokenSource } : null) };
  return {
    ...style, type: "sticker", element, x, y, name, width: (height * natural.w) / natural.h,
    stickerPath: src, naturalWidth: natural.w, naturalHeight: natural.h, logoRef: { ...source.logoRef, color: tint?.color ?? null },
  };
}

const TOLERANCE = 1e-6;
const defined = (object) => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined));

// Every difference between two values, as "path: a, not b".
function differences(actual, expected, path = "") {
  if (typeof actual === "number" && typeof expected === "number") {
    return Math.abs(actual - expected) <= TOLERANCE * Math.max(1, Math.abs(expected)) ? [] : [`${path}: ${actual}, not ${expected}`];
  }
  if (actual && expected && typeof actual === "object" && typeof expected === "object") {
    const [a, b] = Array.isArray(actual) ? [actual, expected] : [defined(actual), defined(expected)];
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((key) => differences(a[key], b[key], path ? `${path}.${key}` : key));
  }
  return Object.is(actual, expected) ? [] : [`${path}: ${JSON.stringify(actual)}, not ${JSON.stringify(expected)}`];
}

const SHAPES = { "3:2": [3, 2], "2:3": [2, 3], "1:1": [1, 1], "4:3": [4, 3], "16:9": [16, 9] };
const SCREEN = { id: "auto", fit: "fill", rotation: "auto", layout: "screen", reflection: false };
const MOCKUP_CHOICES = { own: (own) => own, none: () => null, screen: () => SCREEN, stack: () => ({ ...SCREEN, layout: "stack", fit: "contain" }) };
const withMockup = (tpl, choice) => ({ ...tpl, canvas: { ...tpl.canvas, mockup: MOCKUP_CHOICES[choice](tpl.canvas.mockup ?? null) } });

// Both ways of framing one photo, and every difference between them.
function compare(tpl, { s1, state = {}, exif, luminance = null, base: given = null, logoImage = logoOfNeed, component = componentFromBuiltin(tpl) }) {
  const turned = d4SwapsAxes(d4FromLegacy(state));
  const view = { width: turned ? s1.h : s1.w, height: turned ? s1.w : s1.h, crop: state.normalizedCrop ?? null };
  const base = given ?? { width: (view.crop?.width ?? 1) * view.width, height: (view.crop?.height ?? 1) * view.height };
  const today = todaysBuiltin(tpl, { view, base, exif, luminance, logoImage });

  const geom = geometryFromLegacy(state);
  const doc = framed({ s1, geometry: geom, component, canvas: { ...today.canvas, mockup: tpl.canvas.mockup ?? null } });
  const samples = [];
  const layout = resolveArtboard(doc, envOf(exif, { logoImage, sampleBase: (rect) => { samples.push(rect); return luminance; } }));
  const nodes = layout.resolved.frame;
  const short = Math.min(base.width, base.height);
  const frames = makeFrames(geom, { s1 });
  const pads = (pad) => ["top", "right", "bottom", "left"].map((edge) => pad[edge]);
  return {
    luminance,
    sampled: samples.map(({ x, y, w, h }) => {
      const [left, top] = [Math.max(0, x), Math.max(0, y)];
      return { x: left, y: top, w: Math.min(w, layout.size.w - left), h: Math.min(h, layout.size.h - top) };
    }),
    samplesToday: today.samples.map((rect) => Object.fromEntries(Object.entries(rect).map(([key, px]) => [key, px / short]))),
    ours: nodes.map((node) => nodeInR(node, { layout, frames, view })),
    theirs: today.layers.map((layer) => inR(layer, { view, pad: today.canvas.layoutPad })),
    pads: [pads(layout.pad), pads(today.canvas.layoutPad)],
  };
}

const differencesOf = (compared) => [
  ...differences(compared.pads[0], compared.pads[1], "pad"),
  ...differences(compared.ours, compared.theirs),
  ...(compared.luminance == null ? [] : differences(compared.sampled, compared.samplesToday, "sample")),
];

const BIG = 1e5; // what the old way rounds to whole px is then nothing
const s1Of = ([w, h], scale = 1000 * BIG) => ({ w: w * scale, h: h * scale });

describe.each(FRAME_TEMPLATES.map((tpl) => [tpl.id, tpl]))("as the editor lays a template out today: %s", (_id, tpl) => {
  it("on every shape of photo, around every camera, with every kind of EXIF", () => {
    const wrong = [];
    for (const [shape, ratio] of Object.entries(SHAPES)) {
      for (const choice of Object.keys(MOCKUP_CHOICES)) {
        const template = withMockup(tpl, choice);
        for (const [camera, exif] of Object.entries(EXIF)) {
          const compared = compare(template, { s1: s1Of(ratio), exif });
          wrong.push(...differencesOf(compared).map((difference) => `${shape}, ${choice}, ${camera}: ${difference}`));
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it("with its words over a light photo, a dark one, and one not looked at", () => {
    const wrong = [];
    for (const luminance of [0.2, 0.9, null]) {
      for (const [camera, exif] of Object.entries(EXIF)) {
        const compared = compare(tpl, { s1: s1Of([3, 2]), exif, luminance });
        wrong.push(...differencesOf(compared).map((difference) => `${luminance}, ${camera}: ${difference}`));
      }
    }
    expect(wrong).toEqual([]);
  });

  it("on a photo that is cropped, turned, mirrored and straightened", () => {
    const wrong = [];
    for (const state of [
      { normalizedCrop: { x: 0.1, y: 0.2, width: 0.5, height: 0.6 } },
      { quarterTurns: 1, normalizedCrop: { x: 0.05, y: 0.2, width: 0.9, height: 0.4 } },
      { quarterTurns: 3, flipX: true, normalizedCrop: null },
      { freeAngle: -3, flipY: true, normalizedCrop: { x: 0.2, y: 0.2, width: 0.6, height: 0.6 } },
    ]) {
      for (const choice of ["own", "screen"]) {
        const compared = compare(withMockup(tpl, choice), { s1: s1Of([3, 2]), state, exif: EXIF["Canon R5"] });
        wrong.push(...differencesOf(compared).map((difference) => `${JSON.stringify(state)}, ${choice}: ${difference}`));
      }
    }
    expect(wrong).toEqual([]);
  });

  it("without the logos that have not loaded", () => {
    const wrong = [];
    for (const missing of ["symbol", "wordmark", "lockup"]) {
      for (const [camera, exif] of Object.entries(EXIF)) {
        const compared = compare(tpl, { s1: s1Of([2, 3]), exif, logoImage: (need) => (need.variant.kind === missing ? null : logoOfNeed(need)) });
        wrong.push(...differencesOf(compared).map((difference) => `${missing}, ${camera}: ${difference}`));
      }
    }
    expect(wrong).toEqual([]);
  });

  // The old way's whole pixels, on a preview and on the smallest crop there is.
  it("within a pixel at the size of a preview", () => {
    const wrong = [];
    for (const [s1, crop] of [[{ w: 1471, h: 2200 }, null], [{ w: 1471, h: 2200 }, { x: 0.3, y: 0.4, width: 121 / 1471, height: 114 / 2200 }]]) {
      const compared = compare(tpl, { s1, state: { normalizedCrop: crop }, exif: EXIF["Sony α7C II"], base: crop ? { width: 121, height: 114 } : { width: 1471, height: 2200 } });
      const short = crop ? 114 : 1471;
      for (const [i, ours] of compared.ours.entries()) {
        for (const [field, value] of Object.entries(ours)) {
          if (typeof value !== "number") continue;
          const px = ["x", "y", "width"].includes(field) ? short : short / 1920;
          const off = Math.abs(value - compared.theirs[i][field]) * px;
          if (off > 1) wrong.push(`${short}, ${ours.element}.${field}: ${off} px`);
        }
      }
      expect(compared.ours.map((layer) => layer.element)).toEqual(compared.theirs.map((layer) => layer.element));
    }
    expect(wrong).toEqual([]);
  });
});

// What a template can say and none of them does.
const EVERYTHING = {
  id: "everything", version: 1, name: "Everything", family: "bar",
  canvas: { pad: { top: 0.2, right: 0.15, bottom: 0.25, left: 0.12 }, bg: { type: "solid", color: "#ffffff" }, scrim: { edge: "top", from: "rgba(0,0,0,0.4)", to: "rgba(0,0,0,0)", height: 0.4 } },
  elements: [
    { key: "a", type: "text", content: "{lens_model}", group: "g", anchor: { region: "bottom", h: "left", v: "top" }, style: { font: "serif", italic: true, weight: 600, size: 0.03, rotation: 12, opacity: 70 } },
    { key: "b", type: "text", content: "{camera_model}", group: "g", anchor: { region: "bottom", h: "left", v: "top" }, style: { color: "#777777", size: 0.02, tracking: 0.1 } },
    { key: "c", type: "exif", fields: ["focal", "iso"], labeled: true, anchor: { region: "bottom", h: "right", v: "bottom", dx: -0.01, dy: 0.01, inset: 0.08 } },
    { key: "d", type: "text", content: "Left", anchor: { region: "left", h: "left", v: "top", dx: 0.004 }, style: { rotation: -90 } },
    { key: "e", type: "text", content: "Right", anchor: { region: "right", h: "right", v: "bottom" }, style: { rotation: 90, size: 0.018 } },
    { key: "f", type: "text", content: "On it", anchor: { region: "full", h: "center", v: 0.4, dx: 0.02 } },
    { key: "g", type: "logo", variant: "symbol", strict: true, anchor: { region: "top", h: "left", v: "center" }, soloAnchor: { h: "center" }, style: { rotation: 15, opacity: 60 } },
    { key: "h", type: "logo", variant: "wordmark", strict: true, color: "#141414", anchor: { region: "top", h: "right", v: "center", inset: 0.02 }, soloAnchor: { h: "center" } },
    { key: "i", type: "logo", kind: "wordmark", anchor: { region: "right", h: "left", v: 0.05 }, style: { size: 0.09 } },
    { key: "j", type: "logo", anchor: { region: "left", h: "right", v: "bottom" }, style: { size: 0.4 } },
    { key: "k", type: "logo", color: "#b08d57", anchor: { region: "full", h: "right", v: "top" } },
  ],
};
const everything = { id: "everything", version: 1, name: "Everything", origin: "builtin", format: "frame-builtin@1", def: EVERYTHING };

describe("as the editor lays out what no template says yet", () => {
  it("is laid out the same", () => {
    const wrong = [];
    for (const [shape, ratio] of Object.entries(SHAPES)) {
      for (const [camera, exif] of Object.entries(EXIF)) {
        for (const logoImage of [logoOfNeed, () => null, () => ({ naturalWidth: 400, naturalHeight: 100 }), ({ key }) => ({ src: key })]) {
          const compared = compare(EVERYTHING, { s1: s1Of(ratio), exif, logoImage, component: everything });
          // A picture that has not said its size has its mark's shape, not nothing.
          for (const layer of compared.ours) if (compared.theirs.some((other) => other.element === layer.element && other.naturalWidth === 0)) Object.assign(layer, { naturalWidth: 0, naturalHeight: 0 });
          wrong.push(...differencesOf(compared).map((difference) => `${shape}, ${camera}: ${difference}`));
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it("and so is the one logo of two that a camera has: alone in a dual template, where it is in another", () => {
    for (const family of ["dual", "bar"]) {
      const two = { ...EVERYTHING, family, elements: EVERYTHING.elements.filter((el) => el.key === "g" || el.key === "h") };
      for (const camera of ["Canon R5", "Sony α7C II"]) {
        const compared = compare(two, { s1: s1Of([3, 2]), exif: EXIF[camera], component: { ...everything, def: two } });
        expect(compared.ours).toHaveLength(camera === "Canon R5" ? 2 : 3); // and the scrim
        expect(differencesOf(compared)).toEqual([]);
      }
    }
  });
});

// ── The artboard ─────────────────────────────────────────────────────────────

const template = (id) => FRAME_TEMPLATES.find((tpl) => tpl.id === id);
const S1 = { w: 6000, h: 4000 };
const PAD = { top: 0.1, right: 0.2, bottom: 0.3, left: 0.4 };
const env = envOf(EXIF["Canon R5"]);
const near = (value) => expect.closeTo(value, 9);
const nearRect = (rect) => Object.fromEntries(Object.entries(rect).map(([key, value]) => [key, near(value)]));
const centreOf = (layout, id) => affine.apply(layout.boxes[id].matrix, [0.5, 0.5]);
const sizeOfBox = ({ quad: [a, b, , d] }) => [Math.hypot(b[0] - a[0], b[1] - a[1]), Math.hypot(d[0] - a[0], d[1] - a[1])];
// A photo without a template: `board` as photoDoc takes it.
const plain = ({ geometry: state = {}, children = [], artboardChildren = [], ...size } = {}) => photoDoc({
  s1: S1, photo: { geometry: geometryFromLegacy(state), children }, size, artboard: { children: artboardChildren },
});

describe("the artboard", () => {
  it("is the photo and its margins, the photo's short edge one R", () => {
    const layout = resolveArtboard(plain({ pad: PAD }), env);
    expect(layout).toMatchObject({ size: nearRect({ w: 2.1, h: 1.4 }), pad: PAD, bands: PAD, driver: PHOTO_ID, derivedFill: false });
    expect([layout.mockups, layout.resolved]).toEqual([{}, {}]);
    expect(layout.photo).toMatchObject({ sid: "s1", box: nearRect({ x: 0.4, y: 0.1, w: 1.5, h: 1 }), unit: near(1.5) });
    expect(layout.boxes[PHOTO_ID].quad).toEqual([[0.4, 0.1], [1.9, 0.1], [1.9, 1.1], [0.4, 1.1]].map((point) => point.map(near)));
    expect(affine.apply(layout.photo.toS1n, [0.4, 1.1])).toEqual([near(0), near(1)]);
  });

  it("is the cropped, turned photo's", () => {
    const layout = resolveArtboard(plain({ geometry: { quarterTurns: 1, normalizedCrop: { x: 0, y: 0.25, width: 1, height: 0.5 } } }), env);
    expect(layout.size).toEqual(nearRect({ w: 4000 / 3000, h: 1 }));
    // Its width, as it was taken, is down it: 6000 of the 3000 px the artboard shows.
    expect(layout.photo.unit).toBeCloseTo(2, 12);
    expect(affine.apply(layout.photo.toS1n, [0, 0])).toEqual([near(0.25), near(1)]);
  });

  it("widens to its ratio as the canvas does", () => {
    for (const aspect of ["1:1", "4:5", "16:9", { w: 4, h: 5 }]) {
      for (const pad of [PAD, { top: 0, right: 0, bottom: 0, left: 0 }, { bottom: 0.2 }]) {
        const layout = resolveArtboard(plain({ pad, aspect }), env);
        const today = resolveCanvasPad({ pad, aspect: typeof aspect === "string" ? aspect : `${aspect.w}:${aspect.h}` }, S1.w, S1.h);
        expect(layout.pad).toEqual(nearRect(today));
        const [w, h] = typeof aspect === "string" ? aspect.split(":").map(Number) : [aspect.w, aspect.h];
        expect(layout.size.w / layout.size.h).toBeCloseTo(w / h, 9);
      }
    }
  });

  it("leaves a crop that has the ratio but for the rounding alone, at whatever size", () => {
    const square = (short) => photoDoc({
      s1: S1, photo: { geometry: geometryFromLegacy({ normalizedCrop: { x: 0, y: 0, width: short / S1.w, height: 1 } }) }, size: { aspect: "1:1" },
    });
    expect(resolveArtboard(square(4001), env).pad).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
    expect(resolveArtboard(square(4010), env).pad.top).toBeGreaterThan(0);
  });

  it("goes around a camera, which the margins are outside of", () => {
    const tpl = template("camera-screen");
    const docOf = (instance) => framed({ s1: S1, component: componentFromBuiltin(tpl), canvas: { pad: PAD, mockup: tpl.canvas.mockup }, instance });
    const layout = resolveArtboard(docOf(), env);
    const { spec, camera, screen } = layout.mockups.frame;
    expect(spec).toMatchObject({ id: "canon-eos-r5", fit: "fill", layout: "screen", rotation: "auto" });
    const body = mockupBodyPad(mockupById(spec.id), spec, 1.5, 1);
    expect(Math.min(...Object.values(body))).toBeGreaterThan(0.05);
    for (const edge of ["top", "right", "bottom", "left"]) {
      expect(layout.bands[edge]).toBeCloseTo(PAD[edge], 12);
      expect(layout.pad[edge]).toBeCloseTo(PAD[edge] + body[edge], 12);
    }
    expect(camera).toEqual(nearRect({ x: PAD.left, y: PAD.top, width: layout.size.w - PAD.left - PAD.right, height: layout.size.h - PAD.top - PAD.bottom }));
    expect(screen).toEqual(nearRect(mockupLayout(mockupById(spec.id), spec, { x: layout.pad.left, y: layout.pad.top, width: 1.5, height: 1 }).screen));
    expect(layout.boxes.frame.quad[0]).toEqual([near(PAD.left), near(PAD.top)]);
    expect(sizeOfBox(layout.boxes.frame)).toEqual([near(camera.width), near(camera.height)]);

    // Not when the camera is not shown.
    const hidden = resolveArtboard(docOf({ visible: false }), env);
    expect(hidden.size).toEqual(nearRect({ w: 1.5 + PAD.left + PAD.right, h: 1 + PAD.top + PAD.bottom }));
    expect(hidden.bands).toEqual(hidden.pad);
  });

  it("stands on the camera of the photo: another camera's is another artboard", () => {
    const tpl = template("camera-screen-stack");
    const doc = framed({ s1: S1, component: componentFromBuiltin(tpl), canvas: { pad: PAD, mockup: tpl.canvas.mockup } });
    const canon = resolveArtboard(doc, env);
    const sony = resolveArtboard(doc, envOf(EXIF["Sony α7C II"]));
    expect([canon.mockups.frame.spec.id, sony.mockups.frame.spec.id]).toEqual(["canon-eos-r5", "sony-a7c-ii"]);
    expect(sony.size.h).not.toBeCloseTo(canon.size.h, 2);
    // Its box is the photo below the camera too.
    expect(sizeOfBox(canon.boxes.frame)).toEqual([near(1.5), near(canon.size.h - PAD.top - PAD.bottom)]);
  });

  it("comes back to the same layout when a crop does", () => {
    const tpl = template("bar-full");
    const { canvas } = todaysBuiltin(tpl, { view: { width: 6000, height: 4000 }, base: { width: 6000, height: 4000 }, exif: EXIF["Canon R5"], logoImage: logoOfNeed });
    const at = (normalizedCrop) => resolveArtboard(framed({ s1: S1, geometry: geometryFromLegacy({ normalizedCrop }), component: componentFromBuiltin(tpl), canvas }), env);
    const before = at(null);
    expect(at({ x: 0.1, y: 0.3, width: 0.31, height: 0.57 })).not.toEqual(before);
    expect(at(null)).toEqual(before);
    expect(JSON.parse(JSON.stringify(before))).toEqual(before);
  });

  it("is the same for every rendition of a photo but for its export", () => {
    const doc = fixture.framed;
    const at = (w, h) => resolveArtboard(doc, envOf(EXIF["Canon R5"], { renditions: { s1: { w, h } } }));
    const [{ R3: r, pxPerR: p, key: _k, ...preview }, { R3, pxPerR, key: _key, ...original }] = [at(1467, 2200), at(4000, 6000)];
    expect(preview).toEqual(original);
    expect(R3).toBeGreaterThan(r);
    expect(pxPerR).toBeGreaterThan(p);
  });

  it("has a ratio of its own when it is fixed, its short edge one R", () => {
    const layout = resolveArtboard(fixture.collage, env);
    expect(layout).toMatchObject({ size: { w: 1, h: 1.25 }, pad: { top: 0, left: 0 }, photo: null, R3: null, pxPerR: 4096 });
    const [instance] = fixture.collage.artboards[0].children.filter((node) => node.type === "instance");
    expect(layout.resolved).toEqual({ [instance.id]: [] }); // collage@1 is U5's
    const wide = structuredClone(fixture.collage);
    wide.artboards[0].size.aspect = "16:9";
    expect(resolveArtboard(wide, env).size).toEqual(nearRect({ w: 16 / 9, h: 1 }));
  });
});

describe("the export's scale", () => {
  const rendition = { renditions: { s1: S1 } };
  const scaled = (scale, options = {}) => {
    const doc = plain({ pad: PAD, ...options });
    doc.artboards[0].export = { scale };
    return resolveArtboard(doc, { ...env, ...rendition });
  };

  it("is the photo's own, or a factor of it", () => {
    expect(scaled({ mode: "native" })).toMatchObject({ R3: 4000, pxPerR: 4000 });
    expect(scaled({ mode: "factor", k: 0.5 })).toMatchObject({ R3: 4000, pxPerR: 2000 });
    expect(resolveArtboard(plain(), env)).toMatchObject({ R3: null, pxPerR: null });
  });

  it("is what gives the artboard a width or a long edge", () => {
    expect(scaled({ mode: "width", px: 2100 }).pxPerR).toBeCloseTo(1000, 9);
    const tall = { geometry: { quarterTurns: 1 } };
    const layout = scaled({ mode: "long-edge", px: 1900 }, tall);
    expect(layout.size.h * layout.pxPerR).toBeCloseTo(1900, 9);
    expect(scaled({ mode: "width", px: 1600 }, tall).pxPerR).toBeCloseTo(1000, 9);
  });

  it("is of the crop's whole pixels", () => {
    const state = { freeAngle: 4, normalizedCrop: { x: 0.2, y: 0.2, width: 0.5501, height: 0.5501 } };
    const { size } = rasterize(makeFrames(geometryFromLegacy(state), { s1: S1 }), 1);
    const layout = scaled({ mode: "native" }, { geometry: state });
    expect(layout.pxPerR).toBe(size.h);
    expect(layout.R3).toBeCloseTo(0.5501 * 4000, 6);
    expect(layout.pxPerR).not.toBe(layout.R3);
  });

  it("does not blow a camera's picture up", () => {
    const tpl = template("camera-screen");
    const doc = framed({ s1: S1, component: componentFromBuiltin(tpl), canvas: { pad: PAD, mockup: tpl.canvas.mockup } });
    const layout = resolveArtboard(doc, { ...env, ...rendition });
    const { spec } = layout.mockups.frame;
    const limit = mockupOutputScale(mockupById(spec.id), spec, S1.w, S1.h);
    expect(limit).toBeLessThan(1);
    expect(layout.pxPerR).toBeCloseTo(4000 * limit, 9);
    expect(resolveArtboard(doc, { ...env, renditions: { s1: { w: 600, h: 400 } } }).pxPerR).toBe(400);
    doc.artboards[0].children[1].visible = false;
    expect(resolveArtboard(doc, { ...env, ...rendition }).pxPerR).toBe(4000);
  });
});

// ── The nodes ────────────────────────────────────────────────────────────────

const pin = (h, v) => ({ h, v, of: "parent" });
const text = (patch) => createTextLayer({ id: "t", text: "Tokyo 12", fontFamily: "Inter", fontSize: 96, ...patch });
const textSize = { w: 8 * 0.53 * 96 / 1920, h: (1.2 * 96) / 1920 };

describe("a node's box", () => {
  const boxIn = (child, options = {}) => {
    const layout = resolveArtboard(plain({ pad: PAD, artboardChildren: [child], ...options }), env);
    return { layout, box: layout.boxes[child.id] };
  };

  it("is by the edges its pins are on", () => {
    const { layout, box } = boxIn(text({ place: pin({ edge: "right", d: 0.05 }, { edge: "bottom", d: 0.1 }) }));
    expect(box.quad[2]).toEqual([near(layout.size.w - 0.05), near(layout.size.h - 0.1)]);
    expect(sizeOfBox(box)).toEqual([near(textSize.w), near(textSize.h)]);
    const left = boxIn(text({ place: pin({ edge: "left", d: 0.05 }, { edge: "top", d: 0.1 }) })).box;
    expect(left.quad[0]).toEqual([near(0.05), near(0.1)]);
    const { layout: at } = boxIn(text({ place: pin({ edge: "center", d: -0.2 }, { edge: "center", d: 0.1 }) }));
    expect(centreOf(at, "t")).toEqual([near(at.size.w / 2 - 0.2), near(at.size.h / 2 + 0.1)]);
  });

  it("is turned about its middle, the turned one by the edges", () => {
    const { layout, box } = boxIn(text({ rotation: 90, place: pin({ edge: "left", d: 0.05 }, { edge: "bottom", d: 0.1 }) }));
    const { x, y, w, h } = affine.bbox(box.quad);
    expect([x, layout.size.h - y - h, w, h]).toEqual([0.05, 0.1, textSize.h, textSize.w].map(near));
  });

  it("is as many lines high as it has", () => {
    const { box } = boxIn(text({ text: "Tokyo 12\n2026", lineHeight: 1.5, place: pin({ edge: "left", d: 0 }, { edge: "top", d: 0 }) }));
    expect(sizeOfBox(box)[1]).toBeCloseTo((2 * 1.5 * 96) / 1920, 12);
  });

  it("is a picture's by its width or its height, its crop's shape", () => {
    const place = pin({ edge: "left", d: 0 }, { edge: "top", d: 0 });
    const sticker = (patch) => createImageLayer({ id: "k", source: { kind: "library", id: "ab" }, place, natural: { w: 300, h: 200 }, ...patch });
    expect(sizeOfBox(boxIn(sticker({ height: 0.2 })).box)).toEqual([near(0.3), near(0.2)]);
    expect(sizeOfBox(boxIn(sticker({ width: 0.6, geometry: geometryFromLegacy({ quarterTurns: 1 }) })).box)).toEqual([near(0.6), near(0.9)]);
    const known = resolveArtboard(plain({ artboardChildren: [sticker({ height: 0.2, natural: null })] }), { ...env, pictureSize: () => ({ w: 400, h: 100 }) });
    expect(sizeOfBox(known.boxes.k)).toEqual([near(0.8), near(0.2)]);
    expect(sizeOfBox(boxIn(sticker({ height: 0.2, natural: { w: 0, h: 0 } })).box)).toEqual([near(0.2), near(0.2)]);
  });

  it("is a logo's by the camera's logo", () => {
    const logo = createImageLayer({
      id: "k", source: { kind: "brand-logo", logoRef: { variant: "wordmark", kind: null, strict: false }, bind: "driver" }, height: 0.1,
      place: pin({ edge: "left", d: 0 }, { edge: "top", d: 0 }), natural: { w: 1, h: 1 },
    });
    const { aspect } = registry.byId.get("canon").variants[0];
    expect(sizeOfBox(boxIn(logo).box)[0]).toBeCloseTo((0.1 * Math.round(aspect * 400)) / 400, 12);
    const mine = createImageLayer({ ...logo, source: { kind: "personal-logo", key: "me" } });
    expect(sizeOfBox(boxIn(mine).box)).toEqual([near(0.3), near(0.1)]);
  });

  it("is on its photo for one attached to it, whichever way the photo is turned", () => {
    const children = [
      text({ anchor: { u: 0.25, v: 0.5 } }),
      createImageLayer({ id: "k", source: { kind: "library", id: "ab" }, anchor: { u: 1, v: 0 }, scale: 0.2, rotation: 30, natural: { w: 300, h: 200 } }),
    ];
    const upright = resolveArtboard(plain({ pad: PAD, children }), env);
    expect(centreOf(upright, "t")).toEqual([near(0.4 + 1.5 / 4), near(0.1 + 0.5)]);
    // Against the photo's width, 1.5 R.
    expect(sizeOfBox(upright.boxes.t)).toEqual([near(textSize.w * 1.5), near(textSize.h * 1.5)]);
    expect(centreOf(upright, "k")).toEqual([near(1.9), near(0.1)]);
    expect(sizeOfBox(upright.boxes.k)).toEqual([near(0.3), near(0.2)]);
    const [a, b] = upright.boxes.k.quad;
    expect((Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI).toBeCloseTo(30, 9);

    const turned = resolveArtboard(plain({ children, geometry: { quarterTurns: 1 } }), env);
    expect(centreOf(turned, "t")).toEqual([near(0.5), near(1.5 / 4)]);
    expect(sizeOfBox(turned.boxes.t)).toEqual([near(textSize.w * 1.5), near(textSize.h * 1.5)]);
    expect(turned.boxes.t.quad[0][1]).toBeCloseTo(turned.boxes.t.quad[1][1], 12);
  });

  it("is turned with a photo that is a layer of its own, and what is attached to that", () => {
    const second = createImageLayer({
      id: "second", source: { kind: "source", sid: "s1" }, width: 0.5, rotation: 20, place: pin({ edge: "left", d: 0.2 }, { edge: "top", d: 0.1 }),
      children: [{ ...createOverlayLayer({}), id: "w", type: "shape", shape: "wash", rotation: 0 }, text({ anchor: { u: 0, v: 0 } })],
    });
    const { layout, box } = boxIn(second);
    expect(affine.bbox(box.quad)).toMatchObject({ x: near(0.2), y: near(0.1) });
    expect(sizeOfBox(box)).toEqual([near(0.5), near(0.5 / 1.5)]);
    expect(layout.boxes.w.quad).toEqual(box.quad.map((point) => point.map(near)));
    expect(centreOf(layout, "t")).toEqual(box.quad[0].map(near));
    expect(sizeOfBox(layout.boxes.t)[0]).toBeCloseTo(textSize.w * 0.5, 12);
    const [a, b] = layout.boxes.t.quad;
    expect((Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI).toBeCloseTo(20, 9);
  });

  it("is all of the photo for a wash on it, all of the artboard for one on that", () => {
    const wash = { ...createOverlayLayer({ overlayType: "solid" }) };
    const { box, layout } = boxIn({ id: "w", type: "shape", shape: "wash", rotation: 0, ...wash, ...{ id: "w", type: "shape" } });
    expect(sizeOfBox(box)).toEqual([near(layout.size.w), near(layout.size.h)]);
    const doc = plain({ pad: PAD, children: [{ ...wash, id: "w", type: "shape", shape: "wash", rotation: 0 }], geometry: { freeAngle: 5, normalizedCrop: { x: 0.2, y: 0.2, width: 0.6, height: 0.6 } } });
    const on = resolveArtboard(doc, env);
    expect(on.boxes.w.quad).toEqual(on.boxes[PHOTO_ID].quad.map((point) => point.map(near)));
  });

  it("is around what is in a group; a clip's is its own, and theirs are in it", () => {
    const place = pin({ edge: "left", d: 0 }, { edge: "top", d: 0 });
    const a = text({ id: "a", place });
    const b = text({ id: "b", place: pin({ edge: "right", d: 0 }, { edge: "bottom", d: 0 }) });
    const { layout, box } = boxIn(createGroup({ id: "g", children: [a, b] }));
    expect(sizeOfBox(box)).toEqual([near(layout.size.w), near(layout.size.h)]);
    expect(boxIn(createGroup({ id: "g", children: [] })).box).toBeUndefined();

    const clip = createGroup({ id: "g", kind: "clip", width: 0.5, height: 0.4, place: pin({ edge: "right", d: 0.1 }, { edge: "top", d: 0.2 }), children: [a, b] });
    const { layout: clipped, box: own } = boxIn(clip);
    expect(sizeOfBox(own)).toEqual([near(0.5), near(0.4)]);
    expect(own.quad[0]).toEqual([near(clipped.size.w - 0.6), near(0.2)]);
    expect(clipped.boxes.a.quad[0]).toEqual([near(clipped.size.w - 0.6), near(0.2)]);
    expect(clipped.boxes.b.quad[2]).toEqual([near(clipped.size.w - 0.1), near(0.6)]);
  });

  it("needs nothing but the text measured", () => {
    const { doc } = normalizeDoc(fixture.framed);
    expect(Object.keys(resolveArtboard(doc, { measure }).boxes).sort()).toEqual(["frame", "frame/model", "k1", "photo", "sig", "t1"]);
    expect(needsResources(doc, { measure })).toMatchObject({ logos: [], mockups: [] });
  });

  it("is there for every node of a whole document", () => {
    const { doc } = normalizeDoc(fixture.framed);
    const layout = resolveArtboard(doc, env);
    expect(Object.keys(layout.boxes).sort()).toEqual(["frame", "frame/logo", "frame/model", "k1", "photo", "sig", "t1"]);
    for (const { quad, matrix } of Object.values(layout.boxes)) expect([...quad.flat(), ...matrix].every(Number.isFinite)).toBe(true);
  });
});

describe("a text that says something of its photo", () => {
  const bound = (patch) => text({ place: pin({ edge: "left", d: 0 }, { edge: "top", d: 0 }), bind: { content: "{camera_model}", from: "driver", resolved: "as it was" }, ...patch });
  const wordsIn = (child, more) => resolveArtboard(plain({ artboardChildren: [child] }), { ...env, ...more });

  it("says what that is now, and is as wide", () => {
    const layout = wordsIn(bound());
    expect(layout.texts).toEqual({ t: "Canon EOS R5" });
    expect(sizeOfBox(layout.boxes.t)[0]).toBeCloseTo((12 * 0.53 * 96) / 1920, 12);
    expect(wordsIn(bound({ bind: { exif: { fields: ["focal", "iso"] }, from: PHOTO_ID, resolved: "" } })).texts.t).toBe("50 mm   |   ISO 100");
    expect(wordsIn(bound({ bind: { content: "© {author}", from: "driver", resolved: "" } })).texts.t).toBe("© Y. Wang");
  });

  it("says what it last did without the photo's EXIF", () => {
    expect(wordsIn(bound(), { exif: {} }).texts.t).toBe("as it was");
  });

  it("is in a font that has its letters", () => {
    const sony = { exif: { s1: EXIF["Sony α7C II"] } };
    expect(wordsIn(bound(), { ...sony, hasGlyph: () => false }).texts.t).toBe("a7C II");
    expect(wordsIn(bound(), { ...sony, hasGlyph: () => true }).texts.t).toBe("α7C II");
  });

  it("says it of the photo it names", () => {
    const doc = plain({ artboardChildren: [
      createImageLayer({ id: "second", source: { kind: "source", sid: "s2" }, width: 0.5, place: pin() }),
      bound({ bind: { content: "{camera_model}", from: "second", resolved: "" } }),
    ] });
    doc.sources.s2 = { ...doc.sources.s1 };
    expect(resolveArtboard(doc, { ...env, exif: { ...env.exif, s2: EXIF.iPhone } }).texts).toEqual({ t: "iPhone 15 Pro" });
  });

  it("is on the photo too", () => {
    const doc = plain({ children: [{ ...bound(), place: undefined, anchor: { u: 0.5, v: 0.5 } }] });
    expect(resolveArtboard(doc, env).texts).toEqual({ t: "Canon EOS R5" });
  });

  it("and one that is typed is as it is", () => {
    expect(wordsIn(bound({ bind: null })).texts).toEqual({});
  });
});

// ── Instances ────────────────────────────────────────────────────────────────

const canvasOf = (tpl, exif = EXIF["Canon R5"]) => todaysBuiltin(tpl, { view: { width: 6000, height: 4000 }, base: { width: 6000, height: 4000 }, exif, logoImage: logoOfNeed }).canvas;
function inTemplate(id, instance, more) {
  const tpl = template(id);
  const doc = framed({ s1: S1, component: componentFromBuiltin(tpl), canvas: canvasOf(tpl), instance });
  const layout = resolveArtboard(doc, { ...env, ...more });
  const nodes = Object.fromEntries(layout.resolved.frame.map((node) => [node.element, node]));
  return { doc, layout, nodes };
}

describe("a template's nodes", () => {
  it("are nodes a document can hold", () => {
    for (const tpl of FRAME_TEMPLATES) {
      for (const exif of Object.values(EXIF)) {
        const canvas = canvasOf(tpl, exif);
        const doc = framed({ s1: S1, component: componentFromBuiltin(tpl), canvas });
        const { resolved: { frame } } = resolveArtboard(doc, envOf(exif));
        expect(frame.map((node) => node.id)).toEqual(frame.map((node) => `frame/${node.element}`));
        // As if detached. Those on the photo may be outside it, under a margin.
        const placed = frame.filter((node) => node.place);
        const [board] = doc.artboards;
        const detached = { ...doc, artboards: [{ ...board, children: [...board.children, ...placed] }] };
        expect(validateDoc(detached, { forWrite: true })).toEqual([]);
        expect(normalizeDoc(detached).doc.artboards[0].children.slice(2)).toEqual(placed);
        for (const node of frame) expect(JSON.parse(JSON.stringify(node))).toEqual(node);
      }
    }
  });

  it("are the same from the layout they are in", () => {
    const { doc, layout } = inTemplate("bar-full");
    const instance = doc.artboards[0].children[1];
    expect(resolveInstance(instance, doc.components[instance.component], layout, env)).toEqual(layout.resolved.frame);
  });

  it("know where they came from", () => {
    const { nodes } = inTemplate("bar-full");
    expect(nodes.model).toMatchObject({ bind: { content: "{camera_model}", from: "driver", resolved: "Canon EOS R5" }, text: "Canon EOS R5", autoColor: true });
    expect(nodes.logo).toMatchObject({ source: { kind: "brand-logo", bind: "driver" }, name: LABEL, height: expect.any(Number) });
    expect(nodes.logo.src).toMatch(/^data:logo,canon:/);
  });

  it("stay on their side of the artboard when their words change", () => {
    const { layout, nodes } = inTemplate("bar-full");
    const edge = layout.boxes["frame/model"].quad[0][0];
    const longer = inTemplate("bar-full", { overrides: { model: { text: "Canon EOS R5, one more time" } } });
    expect(longer.layout.boxes["frame/model"].quad[0][0]).toBeCloseTo(edge, 12);
    expect(longer.nodes.model.place).toEqual({ ...nodes.model.place, h: { edge: "left", d: near(nodes.model.place.h.d) } });
  });

  it("on the photo are attached to it, and over it whatever the size", () => {
    const onPhoto = FRAME_TEMPLATES.filter((tpl) => tpl.family === "overlay");
    expect(onPhoto.length).toBeGreaterThan(0);
    for (const tpl of onPhoto) {
      const { nodes } = inTemplate(tpl.id);
      for (const node of Object.values(nodes)) {
        expect(node.place).toBeUndefined();
        if (node.type === "shape") continue;
        expect(node).toMatchObject({ anchor: { u: expect.any(Number), v: expect.any(Number) }, occlusion: null, ...(node.type === "text" ? { autoColor: false } : null) });
      }
    }
  });

  it("over a background made from the photo are black or white by it; over another, as designed", () => {
    const asked = [];
    const sampleBase = (rect) => { asked.push(rect); return 0.9; };
    const { doc, nodes } = inTemplate("bar-full", {}, { sampleBase });
    expect(asked).toEqual([]);
    expect(nodes.model).toMatchObject({ shadow: false });
    doc.artboards[0].fill = { kind: "derived", from: PHOTO_ID, mode: "blur", blur: 40 };
    const [model] = resolveArtboard(doc, { ...env, sampleBase }).resolved.frame;
    expect(model).toMatchObject({ fillColor: "#141414", shadow: true, shadowColor: "#ffffff", autoColor: false });
    expect(asked.length).toBeGreaterThan(0);
  });

  it("are the driver's: a frame of another photo is not laid out", () => {
    const tpl = template("camera-screen");
    const doc = framed({ s1: S1, component: componentFromBuiltin(tpl), canvas: { pad: PAD, mockup: tpl.canvas.mockup }, instance: { slots: { photo: "second" } }, children: [
      createImageLayer({ id: "second", source: { kind: "source", sid: "s1" }, width: 0.5, place: pin() }),
    ] });
    doc.artboards[0].size.target = PHOTO_ID;
    const { mockups, resolved, pad } = resolveArtboard(doc, env);
    expect({ mockups, resolved, pad }).toEqual({ mockups: {}, resolved: { frame: [] }, pad: PAD });
  });

  it("are none when the template is not there, or is one the app does not know", () => {
    const { doc, layout } = inTemplate("bar-full");
    const [, instance] = doc.artboards[0].children;
    expect(resolveInstance(instance, undefined, layout, env)).toEqual([]);
    expect(resolveInstance(instance, { format: "frame-builtin@2", def: {} }, layout, env)).toEqual([]);
  });
});

describe("what the user changed of a template", () => {
  it("is in place of the template's own", () => {
    const { nodes } = inTemplate("bar-full");
    const changed = inTemplate("bar-full", {
      overrides: { model: { text: "Mine", fontSize: 50, fillColor: "#ff0000", id: "no", type: "no", element: "no", visible: false, opacity: null }, gone: { text: "x" } },
    });
    expect(changed.nodes.model).toEqual({ ...nodes.model, text: "Mine", bind: null, fontSize: 50, fillColor: "#ff0000", autoColor: false, visible: false, place: changed.nodes.model.place });
    const { model: _a, ...others } = nodes;
    const { model: _b, ...same } = changed.nodes;
    expect(same).toEqual(others);
  });

  it("can be the font, whose letters the words are then in", () => {
    const sony = { exif: { s1: EXIF["Sony α7C II"] }, hasGlyph: (family) => family === "Inter" };
    expect(inTemplate("bar-full", {}, { ...sony, hasGlyph: () => false }).nodes.model.text).toBe("a7C II");
    expect(inTemplate("bar-full", { overrides: { model: { fontFamily: "Inter" } } }, sony).nodes.model).toMatchObject({ text: "α7C II", fontFamily: "Inter" });
    expect(inTemplate("bar-full", { overrides: { model: { fontFamily: "Caveat" } } }, sony).nodes.model.text).toBe("a7C II");
  });

  it("can be what the words are of", () => {
    const { nodes } = inTemplate("bar-full", { overrides: { model: { bind: { content: "{lens_model}" } } } });
    expect(nodes.model).toMatchObject({ text: "RF50mm F1.2 L USM", bind: { content: "{lens_model}", from: "driver", resolved: "RF50mm F1.2 L USM" } });
  });

  it("gives words to a line the photo has none for, which takes its place in the stack", () => {
    const ricoh = { exif: { s1: EXIF["Ricoh GR"] } };
    const without = inTemplate("bar-full", {}, ricoh);
    expect(without.nodes.lens).toBeUndefined();
    const { nodes, layout } = inTemplate("bar-full", { overrides: { lens: { text: "18.3mm" } } }, ricoh);
    expect(nodes.lens.text).toBe("18.3mm");
    expect(centreOf(layout, "frame/model")[1]).toBeLessThan(centreOf(without.layout, "frame/model")[1]);
  });

  it("is where it was dragged to, on the artboard or on the photo", () => {
    const place = pin({ edge: "right", d: 0.02 }, { edge: "top", d: 0.03 });
    const bar = inTemplate("bar-full", { overrides: { model: { place } } });
    expect(bar.nodes.model).toMatchObject({ place, bind: { content: "{camera_model}" } });
    const [x, , w] = Object.values(affine.bbox(bar.layout.boxes["frame/model"].quad));
    expect(x + w).toBeCloseTo(bar.layout.size.w - 0.02, 9);

    const overlay = FRAME_TEMPLATES.find((tpl) => tpl.family === "overlay" && tpl.elements.some((el) => el.type === "text"));
    const el = overlay.elements.find((item) => item.type === "text");
    const on = inTemplate(overlay.id, { overrides: { [el.key]: { place, fontSize: 60, text: "Here" } } });
    expect(on.nodes[el.key].place).toBeUndefined();
    const box = affine.bbox(on.layout.boxes[`frame/${el.key}`].quad);
    expect([box.x + box.w, box.y]).toEqual([near(on.layout.size.w - 0.02), near(0.03)]);
    expect(on.nodes[el.key].fontSize).toBeCloseTo(60 / on.layout.photo.unit, 9);
  });

  it("can be another logo, or its colour", () => {
    const { nodes } = inTemplate("bar-full");
    const red = inTemplate("bar-full", { overrides: { logo: { tint: { color: "#b08d57" } } } });
    expect(red.nodes.logo).toEqual({ ...nodes.logo, tint: { color: "#b08d57" }, src: expect.stringContaining("#b08d57") });
    const mine = inTemplate("bar-full", { overrides: { logo: { source: { kind: "personal-logo", key: "me" } } } });
    expect(mine.nodes.logo).toMatchObject({ source: { kind: "personal-logo", key: "me" }, src: "data:logo,me,null", natural: { w: 300, h: 100 }, name: null });
    expect(mine.nodes.logo.tint).toBeUndefined();
    expect(inTemplate("bar-full", { overrides: { logo: { source: { kind: "library", id: "ab" } } } }).nodes.logo).toBeUndefined(); // not a logo
    // The template's colour goes with its logo.
    const gold = framed({ s1: S1, component: everything, canvas: EVERYTHING.canvas, instance: { overrides: { k: { source: { kind: "personal-logo", key: "me" } } } } });
    expect(resolveArtboard(gold, env).resolved.frame.at(-1)).toMatchObject({ element: "k", src: "data:logo,me,null" });
    // Also where the camera has none.
    const phone = inTemplate("bar-full", { overrides: { logo: { source: { kind: "personal-logo", key: "me" } } } }, { exif: { s1: {} } });
    expect(phone.nodes.logo.src).toBe("data:logo,me,null");
  });

  it("can be gone, and leaves the others where they are", () => {
    const { nodes } = inTemplate("bar-full");
    const { lens: _lens, ...others } = nodes;
    expect(inTemplate("bar-full", { hidden: ["lens", "never"] }).nodes).toEqual(others);
  });
});

describe("a user template's nodes", () => {
  const PAD_OF = { top: 0.05, right: 0.05, bottom: 0.25, left: 0.05 };
  const saved = (canvas = {}) => templateFromLayers({
    id: "user:1", name: "Mine",
    layers: [
      createOverlayLayer({ overlayType: "gradient", sourceLabel: "Shade" }),
      createDefaultLayer({ text: "Canon EOS R5", x: 0.1, y: 1.12, fontSize: 60, rotation: 10, align: "left", tokenSource: { content: "{camera_model}" }, fillColor: "#333333" }),
      createDefaultLayer({ text: "typed α", x: 0.5, y: 1.12, fontSize: 24, glow: true, glowBlur: 11, strokeEnabled: true, strokeWidth: 2 }),
      createDefaultLayer({ text: "Fujinon", x: 0.5, y: 1.2, fontSize: 24, tokenSource: { content: "{lens_model}" } }),
      createStickerLayer({ stickerPath: "data:image/png;base64,AA", naturalWidth: 900, naturalHeight: 300, sourceLabel: "Canon" }, { x: 0.9, y: 1.12, scale: 0.1, rotation: 90, logoRef: { variant: "wordmark", kind: null, strict: false, color: "#141414" } }),
      createStickerLayer({ stickerPath: "data:image/png;base64,AA", naturalWidth: 300, naturalHeight: 100, sourceLabel: "Me" }, { x: 0.7, y: 1.12, scale: 0.05, logoRef: { source: "personal", id: "me", color: "#ffffff" } }),
      createStickerLayer({ stickerPath: "/s/0123456789012345678901234567890123456789.png", naturalWidth: 200, naturalHeight: 400, sourceLabel: "Cat" }, { x: 0.3, y: 0.2, scale: 0.15, rotation: -8, shadow: true }),
    ],
    geom: outputGeometry({ fullW: 6000, fullH: 4000, pad: PAD_OF }), pad: PAD_OF, bg: { color: "#ffffff" }, measure, ...canvas,
  }).template;

  // A template from before it kept every size (the glow, a sticker's shadow).
  const old = () => {
    const tpl = saved();
    for (const layer of tpl.layers) {
      if (!layer.sizeS) continue;
      delete layer.sizeS.glowBlur;
      if (layer.type === "sticker") delete layer.sizeS;
    }
    delete tpl.layers[1].shadowBlur;
    delete tpl.layers[1].sizeS.shadowBlur;
    return tpl;
  };

  // userTemplateLayers (state/useFrameTool.js), placed.
  function todaysUser(asGiven, { view, exif }) {
    const tpl = withMockupFor(asGiven, exif, view.width, view.height);
    const layoutPad = resolveCanvasPad(tpl.canvas, view.width, view.height);
    const geom = outputGeometry({ fullW: view.width, fullH: view.height, pad: layoutPad });
    const layers = userPresetLayers(layersFromTemplate(tpl, {
      geom, exif, profile: PROFILE, measure,
      logoFor(ref) {
        if (ref.source === "personal") return logoOfNeed(ref);
        const [need] = collectLogoNeeds({ elements: [{ type: "logo", ...ref, color: ref.color ?? undefined }] }, exif, registry, { outH: 1600 });
        return need ? logoOfNeed(need) : null;
      },
    }), { label: LABEL });
    return { layoutPad, layers: placeOnPhoto(layers, view, null, layoutPad) };
  }

  function bothWays(tpl, { s1, exif }) {
    const view = { width: s1.w, height: s1.h, crop: null };
    const today = todaysUser(tpl, { view, exif });
    const doc = framed({ s1, component: componentFromUserTemplate(tpl), canvas: tpl.canvas });
    expect(validateDoc(doc, { forWrite: true })).toEqual([]);
    const layout = resolveArtboard(doc, envOf(exif));
    const ours = layout.resolved.frame.map((node) => {
      if (node.type !== "image") return nodeInR(node, { layout, view });
      const [x, y] = centreOf(layout, node.id);
      return { x, y, width: sizeOfBox(layout.boxes[node.id])[0], src: node.src ?? node.source.path, name: node.name, rotation: node.rotation, element: node.element, shadowBlur: node.shadowBlur, shadowY: node.shadowY, glowBlur: node.glowBlur };
    });
    const theirs = today.layers.map((layer) => {
      const all = inR(layer, { view, pad: today.layoutPad });
      if (layer.type !== "sticker") return all;
      const { x, y, width, stickerPath: src, name, rotation, element, shadowBlur, shadowY, glowBlur } = all;
      return { x, y, width, src, name, rotation, element, shadowBlur, shadowY, glowBlur };
    });
    return { differences: [...differences(layout.pad, today.layoutPad, "pad"), ...differences(ours, theirs)], count: theirs.length };
  }

  it.each([["as it is saved now", saved()], ["as it was saved before", old()], ["with a ratio", saved({ aspect: "9:16" })], ["around a camera", saved({ mockup: SCREEN })]])("are where they are today: %s", (_name, tpl) => {
    for (const s1 of [S1, { w: 3000, h: 4500 }, { w: 5000, h: 2100 }]) {
      for (const [camera, count] of [["Canon R5", 7], ["none", 4]]) {
        const compared = bothWays(tpl, { s1, exif: EXIF[camera] });
        expect(compared.differences).toEqual([]);
        expect(compared.count).toBe(count);
      }
    }
  });

  it("keep their template's pins and their own pictures", () => {
    const tpl = saved();
    const doc = framed({ s1: { w: 3000, h: 4500 }, component: componentFromUserTemplate(tpl), canvas: tpl.canvas });
    const nodes = Object.fromEntries(resolveArtboard(doc, env).resolved.frame.map((node) => [node.element, node]));
    expect(Object.keys(nodes)).toEqual(["l0", "l1", "l2", "l3", "l4", "l5", "l6"]);
    expect(nodes.l1.place).toEqual({ ...tpl.layers[1].pin, of: "parent" });
    expect(nodes.l1).toMatchObject({ align: "left", bind: { content: "{camera_model}", from: "driver", resolved: "Canon EOS R5" }, fontSize: near(tpl.layers[1].sizeS.fontSize * 1920) });
    expect(nodes.l2).toMatchObject({ text: "typed α", bind: null });
    expect(nodes.l4).toMatchObject({ source: { kind: "brand-logo", logoRef: { variant: "wordmark", kind: null, strict: false }, bind: "driver" }, tint: { color: "#141414" }, height: tpl.layers[4].heightS });
    expect(nodes.l5).toMatchObject({ source: { kind: "personal-logo", key: "me" }, name: "Me" });
    expect(nodes.l6).toMatchObject({ source: { kind: "library", id: "0123456789012345678901234567890123456789" }, natural: { w: 200, h: 400 }, name: "Cat" });
    expect(nodes.l0).toMatchObject({ type: "shape", shape: "wash", name: "Shade" });
  });

  it("are called by the camera, or by the logo they are", () => {
    const tpl = saved();
    const swap = { source: { kind: "personal-logo", key: "other" } };
    const doc = framed({ s1: S1, component: componentFromUserTemplate(tpl), canvas: tpl.canvas, instance: { overrides: { l4: swap, l5: { tint: { color: "#ff0000" } } } } });
    const names = (document) => Object.fromEntries(resolveArtboard(document, env).resolved.frame.filter((node) => node.src).map((node) => [node.element, node.name]));
    expect(names(doc)).toEqual({ l4: null, l5: "Me" });
    expect(names(framed({ s1: S1, component: componentFromUserTemplate(tpl), canvas: tpl.canvas }))).toEqual({ l4: LABEL, l5: "Me" });
  });

  it("can be changed and hidden like a built-in's", () => {
    const tpl = saved();
    const doc = framed({ s1: S1, component: componentFromUserTemplate(tpl), canvas: tpl.canvas, instance: { overrides: { l2: { text: "now α", fontSize: 12 }, l0: { opacity: 20 } }, hidden: ["l1"] } });
    const nodes = Object.fromEntries(resolveArtboard(doc, env).resolved.frame.map((node) => [node.element, node]));
    expect(nodes.l1).toBeUndefined();
    expect(nodes.l2).toMatchObject({ text: "now α", fontSize: 12 });
    expect(nodes.l0.opacity).toBe(20);
  });
});

// ── What it needs, and its key ───────────────────────────────────────────────

describe("what has to be loaded", () => {
  it("is the logos, fonts and cameras of the template, and the document's own", () => {
    const tpl = template("bar-full");
    const doc = framed({
      s1: S1, component: componentFromBuiltin(tpl), canvas: canvasOf(tpl), instance: { overrides: { lens: { fontFamily: "Caveat", text: "my lens" } } },
      children: [
        text({ place: pin({ edge: "left", d: 0 }, { edge: "top", d: 0 }), bind: { content: "{camera_model}", from: "driver", resolved: "old" } }),
        createImageLayer({ id: "k", source: { kind: "library", id: "ab", path: "/s/ab.png" }, height: 0.1, place: pin(), natural: { w: 1, h: 1 } }),
        createImageLayer({ id: "k2", source: { kind: "library", id: "ab", path: "/s/ab.png" }, height: 0.2, place: pin(), natural: { w: 1, h: 1 } }),
        createImageLayer({ id: "m", source: { kind: "personal-logo", key: "me" }, height: 0.1, place: pin(), natural: { w: 1, h: 1 } }),
      ],
    });
    const needs = needsResources(doc, envOf(EXIF["Sony α7C II"]));
    expect(needs.logos.map((need) => need.key ?? need.id)).toEqual([expect.stringMatching(/^sony:/), "me"]);
    expect(needs.logos[0].heightPx).toBeGreaterThanOrEqual(320);
    expect(needs.stickers).toEqual([{ kind: "library", id: "ab", path: "/s/ab.png" }]);
    expect(needs.mockups).toEqual([]);
    const said = needs.fonts.map((layer) => [layer.fontFamily, layer.text]);
    // The α is asked for before it is known whether the font has one.
    expect(said).toContainEqual(["Inter", "α7C II"]);
    expect(said).toContainEqual(["Caveat", "my lens"]);
    expect(needs.fonts.every((layer) => layer.type === "text")).toBe(true);
    expect(new Set(needs.fonts.map((layer) => JSON.stringify(layer))).size).toBe(needs.fonts.length);
  });

  it("has every font and logo the layout then asks for, whichever are loaded by then", () => {
    for (const tpl of FRAME_TEMPLATES) {
      for (const exif of Object.values(EXIF)) {
        for (const loaded of [logoOfNeed, () => null]) {
          const asked = [];
          const world = envOf(exif, { logoImage: (need) => { asked.push(need.key); return loaded(need); } });
          const doc = framed({ s1: S1, component: componentFromBuiltin(tpl), canvas: canvasOf(tpl, exif) });
          const needs = needsResources(doc, world);
          expect(asked).toEqual([]);
          const fonts = new Set(needs.fonts.map(({ fontFamily, fontWeight, italic }) => `${fontFamily} ${fontWeight} ${italic}`));
          for (const node of resolveArtboard(doc, world).resolved.frame) {
            if (node.type === "text") expect(fonts).toContain(`${node.fontFamily} ${node.fontWeight} ${node.italic}`);
          }
          expect(needs.logos.map((need) => need.key)).toEqual(expect.arrayContaining(asked));
          expect(needs.mockups).toEqual(tpl.canvas.mockup ? [resolveArtboard(doc, world).mockups.frame.spec.id] : []);
        }
      }
    }
  });

  it("is a line's font as the line above it has it too, and a logo at the size it has", () => {
    const needs = needsResources(framed({ s1: S1, component: everything, canvas: EVERYTHING.canvas }), env);
    const fonts = needs.fonts.filter((layer) => layer.text === "Canon EOS R5").map(({ fontFamily, fontWeight, italic }) => [fontFamily, fontWeight, italic]);
    expect(fonts).toEqual([[expect.any(String), 400, false], [expect.any(String), 600, true]]);
    expect(fonts[0][0]).not.toBe(fonts[1][0]);
    expect(Math.max(...needs.logos.map((need) => need.heightPx))).toBeGreaterThan(600);
  });

  it("is a user template's", () => {
    const tpl = templateFromLayers({
      id: "user:1", name: "Mine",
      layers: [
        createDefaultLayer({ text: "x", fontFamily: "Caveat", tokenSource: { content: "{camera_model}" } }),
        createDefaultLayer({ text: "typed", fontFamily: "Inter" }),
        createStickerLayer({ stickerPath: "/s/a.png", naturalWidth: 2, naturalHeight: 1 }),
        createStickerLayer({ stickerPath: "data:", naturalWidth: 2, naturalHeight: 1 }, { logoRef: { source: "personal", id: "me", color: null } }),
        createStickerLayer({ stickerPath: "data:", naturalWidth: 2, naturalHeight: 1 }, { logoRef: { variant: "symbol", kind: null, strict: false, color: null } }),
        createOverlayLayer({}),
      ],
      geom: outputGeometry({ fullW: 3000, fullH: 2000 }), pad: {}, bg: null, measure,
    }).template;
    const needs = needsResources(framed({ s1: S1, component: componentFromUserTemplate(tpl), canvas: tpl.canvas }), env);
    expect(needs.fonts.map((layer) => [layer.fontFamily, layer.text])).toEqual([["Caveat", "Canon EOS R5"], ["Inter", "typed"]]);
    expect(needs.stickers).toEqual([{ kind: "file", path: "/s/a.png" }]);
    expect(needs.logos).toEqual([{ source: "personal", id: "me", color: null }, expect.objectContaining({ key: expect.stringMatching(/^canon:/) })]);
  });

  it("is nothing for a collage", () => {
    expect(needsResources(fixture.collage, env)).toEqual({ logos: [], fonts: [], mockups: [], stickers: [] });
  });
});

describe("the layout's key", () => {
  const doc = () => structuredClone(fixture.framed);
  const keyWith = (change, more = {}) => {
    const changed = doc();
    change(changed.artboards[0], changed);
    return layoutKey(changed, { ...env, ...more });
  };
  const same = keyWith(() => {});

  it("is the layout's own, and the same for the same", () => {
    expect(resolveArtboard(doc(), env).key).toBe(same);
    expect(layoutKey(doc(), { ...env, measure: () => 0 })).toBe(same);
  });

  it("does not change with what moves nothing", () => {
    expect(keyWith(({ children: [photo] }) => { photo.adjustments = []; photo.masks[0].feather = 0.3; photo.style = { radius: 10, shadow: 0 }; })).toBe(same);
    expect(keyWith(({ children }) => { children[2].name = "x"; children[2].locked = true; children[2].opacity = 10; })).toBe(same);
    expect(keyWith((board) => { board.fill = { kind: "solid", color: "#000000" }; board.name = "x"; })).toBe(same);
    expect(keyWith((_board, whole) => { whole.sources.s1.path = "/elsewhere"; whole.encode.quality = 10; })).toBe(same);
  });

  it("changes with what does", () => {
    const keys = [
      keyWith((board) => { board.size.pad.bottom = 0.2; }),
      keyWith((board) => { board.size.aspect = "1:1"; }),
      keyWith((board) => { board.export.scale = { mode: "factor", k: 2 }; }),
      keyWith((board) => { board.fill = { kind: "derived", from: "photo", mode: "blur" }; }),
      keyWith(({ children: [photo] }) => { photo.geometry.crop.w = 0.7; }),
      keyWith(({ children: [photo] }) => { photo.children[0].anchor.u = 0.4; }),
      keyWith(({ children }) => { children[1].overrides.model.text = "other"; }),
      keyWith(({ children }) => { children[1].hidden = []; }),
      keyWith(({ children }) => { children[1].params.mockup = SCREEN; }),
      keyWith(({ children }) => { children[2].fontSize = 41; }),
      keyWith((_board, whole) => { whole.sources.s1.s1Aspect = 0.75; }),
      keyWith((_board, whole) => { whole.components["builtin:bar-id@1"].def.canvas.pad.bottom = 1; }),
      keyWith(() => {}, { exif: { s1: EXIF.iPhone } }),
      keyWith(() => {}, { profile: { author: "Someone" } }),
      keyWith(() => {}, { renditions: { s1: S1 } }),
      keyWith(() => {}, { label: { s1: "Other" } }),
      keyWith(() => {}, { version: 2 }),
    ];
    expect(new Set([same, ...keys]).size).toBe(keys.length + 1);
  });
});
