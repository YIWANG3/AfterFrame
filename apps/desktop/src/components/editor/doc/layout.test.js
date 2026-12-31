import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import fixture from "../../../../shared/fixtures/edit-document.json";
import { DEFAULT_GEOMETRY, createGroup, createImageLayer, createInstance, createTextLayer, normalizeDoc, validateDoc } from "../../../../shared/editDocument.mjs";
import { affine, d4FromLegacy, d4SwapsAxes, geometryFromLegacy, makeFrames, rasterize } from "../../../../shared/editGeometry.mjs";
import { FRAME_TEMPLATES } from "../frameTemplates";
import { outputGeometry, templateFromLayers } from "../frameUserTemplates";
import { resolveCanvasPad } from "../imageMath";
import { mockupById } from "../mockups";
import { logoHeightFactor, withBrandLogos } from "../render/frameLogos";
import { mockupBodyPad, mockupLayout, mockupOutputScale } from "../render/mockupLayout";
import { createDefaultLayer, createOverlayLayer, createStickerLayer } from "../textState";
import { docFromAgentRecipe } from "./agentRecipe";
import { componentFromBuiltin, componentFromUserTemplate, componentId } from "./components";
import { withColors } from "./frameColors";
import { lostLogosOf } from "./boardLayers";
import { boundSidOf, cameraOf, effectiveScale, layoutKey, needsResources, resolveArtboard, resolveInstance, savedScaleOf } from "./layout";
import { newPicture, placedAt } from "./newNodes";
import { PHOTO_ID, photoDoc } from "./photoDoc";
import { sampledBoard } from "./sampledBoard";
import {
  EXIF, LABEL, MOCKUP_CHOICES, SCREEN, SHAPES, differences, envOf, inR, logoOfNeed, measure, registry, s1Of, savedTemplate, stubbedDocument,
  swapLogo, todaysBuiltin, todaysUser, withLogoShadow, withMockup,
} from "./testing/todaysFrame";
import { overPhoto } from "./testing/overPhoto";

beforeAll(() => { vi.stubGlobal("document", stubbedDocument()); });
afterAll(() => vi.unstubAllGlobals());

// ── The document of a photo in a template ────────────────────────────────────

const fillOf = (bg) => (bg?.mode ? { kind: "derived", from: PHOTO_ID, mode: bg.mode } : { kind: "solid", color: bg?.color ?? "#ffffff" });

function framed({ s1, geometry: geom, component, canvas, instance = {}, photo = {}, children = [] }) {
  const cid = componentId(component.def);
  return photoDoc({
    s1,
    photo: { geometry: geom, ...photo },
    artboard: {
      fill: fillOf(canvas.bg),
      children: [
        createInstance({ id: "frame", component: cid, slots: { photo: PHOTO_ID }, params: canvas.mockup ? { mockup: canvas.mockup } : {}, ...instance }),
        ...children,
      ],
    },
    size: { pad: canvas.pad, aspect: canvas.aspect ?? null, target: canvas.mockup ? "frame" : PHOTO_ID },
    components: { [cid]: component },
  });
}

// A resolved node the same way, in the fields a frame's layer has; one that is on the photo by
// where it is over that, as such a layer is.
function nodeInR(node, { layout, frames, view }) {
  if (node.type === "shape") {
    const { type: _t, shape, id: _id, name: _name, visible, locked, blend, rotation, element, ...wash } = node;
    expect({ shape, visible, locked, blend, rotation, box: layout.boxes[node.id].quad[0] }).toEqual({
      shape: "wash", visible: true, locked: false, blend: "normal", rotation: 0, box: [layout.photo.box.x, layout.photo.box.y].map((v) => expect.closeTo(v, 9)),
    });
    return { type: "overlay", element, ...wash };
  }
  const {
    type, id: _id, element, place: _place, name, visible: _v, locked: _l, blend: _b, bind, autoColor: _auto, anchor, occlusion: _z, depth: _d, scale,
    source, tint, natural, src, height, sourceVersions: _sv, geometry: _g, fit: _f, process: _p, adjustments: _a, masks: _m, style: _s, children: _c, ...style
  } = node.anchor ? overPhoto(node, { frames }) : node;
  const { from: _from, resolved: _resolved, ...tokenSource } = bind ?? {};
  const said = type === "text" ? { ...style, type, ...(bind ? { tokenSource } : null) } : {
    ...style, type: "sticker", stickerPath: src, naturalWidth: natural.w, naturalHeight: natural.h, logoRef: { ...source.logoRef, color: tint?.color ?? null },
  };
  if (anchor) return inR({ ...said, scale, presetKey: element, sourceLabel: name ?? undefined }, { view, pad: layout.pad });
  const [x, y] = affine.apply(layout.boxes[node.id].matrix, [0.5, 0.5]);
  return { ...said, element, x, y, ...(type === "image" ? { name, width: (height * natural.w) / natural.h } : null) };
}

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
    // Its logos on the photo with their shadow (withLogoShadow): the one thing meant to differ.
    theirs: today.layers.map((layer) => withLogoShadow(inR(layer, { view, pad: today.canvas.layoutPad }), tpl, layout.size.w)),
    pads: [pads(layout.pad), pads(today.canvas.layoutPad)],
    width: layout.size.w,
  };
}

const differencesOf = (compared) => [
  ...differences(compared.pads[0], compared.pads[1], "pad"),
  ...differences(compared.ours, compared.theirs),
  ...(compared.luminance == null ? [] : differences(compared.sampled, compared.samplesToday, "sample")),
];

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
    for (const luminance of [0.2, 0.5, 0.6, 0.9, null]) {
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

describe("a template's logo", () => {
  // Its nodes, and the artboard's width in R.
  function logosOf(id) {
    const { ours, width } = compare(FRAME_TEMPLATES.find((tpl) => tpl.id === id), { s1: s1Of([3, 2]), exif: EXIF["Canon R5"] });
    return { logos: ours.filter(({ type }) => type === "sticker"), width };
  }

  // R2's C8 (question 1 b): today's editor gave them none, what it saved neither.
  it("on the photo has the frame renderer's soft shadow: black, 45 %, a blur of 10 in 1/1920 of the artboard's width", () => {
    for (const id of ["overlay-exif", "overlay-stack", "overlay-corners", "overlay-top", "corner-logo"]) {
      const { logos, width } = logosOf(id);
      expect(logos.length, id).toBeGreaterThan(0);
      for (const logo of logos) {
        expect(logo, id).toMatchObject({ shadow: true, shadowColor: "#000000", shadowOpacity: 45, shadowX: 0, shadowY: 0 });
        expect(logo.shadowBlur, id).toBeCloseTo(10 * width, 9);
      }
    }
  });

  it("in a margin has none, on a background made from the photo too: it is recoloured there", () => {
    for (const id of ["bar-id", "border-stack", "blur-card", "blur-story", "palette-45"]) {
      const { logos } = logosOf(id);
      expect(logos.length, id).toBeGreaterThan(0);
      for (const logo of logos) expect(logo.shadow, id).toBe(false);
    }
  });
});

// What a template can say and none of them does.
const EVERYTHING = {
  id: "everything", version: 1, name: "Everything", family: "bar",
  canvas: { pad: { top: 0.2, right: 0.15, bottom: 0.25, left: 0.12 }, bg: { type: "solid", color: "#ffffff" }, scrim: { edge: "top", from: "rgba(0,0,0,0.4)", to: "rgba(0,0,0,0)", height: 0.4 } },
  elements: [
    { key: "a", type: "text", content: "{lens_model}", group: "g", anchor: { region: "bottom", h: "left", v: "top", dx: 0.006 }, style: { font: "serif", italic: true, weight: 600, size: 0.03, rotation: 12, opacity: 70 } },
    { key: "b", type: "text", content: "{camera_model}", group: "g", anchor: { region: "bottom", h: "left", v: "top" }, style: { color: "#777777", size: 0.02, tracking: 0.1 } },
    { key: "c", type: "exif", fields: ["focal", "iso"], labeled: true, anchor: { region: "bottom", h: "right", v: "bottom", dx: -0.01, dy: 0.01, inset: 0.08 } },
    { key: "d", type: "text", content: "Left", anchor: { region: "left", h: "left", v: "top", dx: 0.004 }, style: { rotation: -90 } },
    { key: "e", type: "text", content: "Right", anchor: { region: "right", h: "right", v: "bottom", dy: 0.007 }, style: { rotation: 90, size: 0.018 } },
    { key: "f", type: "text", content: "On it", anchor: { region: "full", h: "center", v: 0.4, dx: 0.02 } },
    { key: "g", type: "logo", variant: "symbol", strict: true, anchor: { region: "top", h: "left", v: "center" }, soloAnchor: { h: "center" }, style: { rotation: 15, opacity: 60 } },
    { key: "h", type: "logo", variant: "wordmark", strict: true, color: "#141414", anchor: { region: "top", h: "right", v: "center", inset: 0.02 }, soloAnchor: { h: "center" } },
    { key: "i", type: "logo", kind: "wordmark", anchor: { region: "right", h: "left", v: 0.05 }, style: { size: 0.09 } },
    { key: "j", type: "logo", anchor: { region: "left", h: "right", v: "bottom" }, style: { size: 0.4 } },
    // Three lines, the first of which some cameras have no words for, one of no size.
    { key: "t1", type: "text", content: "{lens_model}", group: "t", anchor: { region: "top", h: "center", v: "center" }, style: { font: "mono", weight: 700, size: 0.03, color: "#101010" } },
    { key: "t2", type: "text", content: "{camera_model}", group: "t", anchor: { region: "top", h: "center", v: "center" }, style: { size: 0.018, color: "#303030" } },
    { key: "t3", type: "exif", fields: ["iso"], group: "t", anchor: { region: "top", h: "center", v: "center" } },
    { key: "k", type: "logo", color: "#b08d57", anchor: { region: "full", h: "right", v: "top" } },
  ],
};
const everything = { id: "everything", version: 1, name: "Everything", origin: "builtin", format: "frame-builtin@1", def: EVERYTHING };

describe("as the editor lays out what no template says yet", () => {
  it("is laid out the same", () => {
    const wrong = [];
    for (const [shape, ratio] of Object.entries(SHAPES)) {
      for (const [camera, exif] of Object.entries(EXIF)) {
        const ofSize = (naturalWidth) => ({ key }) => ({ src: key, naturalWidth, naturalHeight: 100 });
        for (const logoImage of [logoOfNeed, () => null, () => ({ naturalWidth: 400, naturalHeight: 100 }), ofSize(190), ofSize(155), ({ key }) => ({ src: key })]) {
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

    // The camera that is drawn, as settled.
    expect(cameraOf(layout)).toBe(spec);

    // Not when the camera is not shown: nothing is drawn around the photo, and what is
    // laid out of it is there for when it is shown again.
    const bare = nearRect({ w: 1.5 + PAD.left + PAD.right, h: 1 + PAD.top + PAD.bottom });
    const hidden = resolveArtboard(docOf({ visible: false }), env);
    expect(hidden.size).toEqual(bare);
    expect(hidden.bands).toEqual(hidden.pad);
    expect([hidden.camera, cameraOf(hidden)]).toEqual([null, null]);
    expect(hidden.mockups.frame.spec.id).toBe("canon-eos-r5");

    // Nor does it matter how deep in groups it is, if they are shown.
    const inGroups = (...groups) => {
      const doc = docOf();
      const { children } = doc.artboards[0];
      children[1] = groups.reduce((node, patch, i) => createGroup({ id: `g${i}`, children: [node], ...patch }), children[1]);
      expect(validateDoc(doc, { forWrite: true })).toEqual([]);
      return doc;
    };
    const grouped = inGroups({}, {});
    expect(needsResources(grouped, env).mockups).toEqual(["canon-eos-r5"]);
    const { boxes: { g0, g1, ...boxes }, key: _key, ...within } = resolveArtboard(grouped, env);
    const { key: _other, ...same } = layout;
    expect({ ...within, boxes }).toEqual(same);
    expect([g0.quad, g1.quad]).toEqual([0, 1].map(() => boxes.frame.quad.map((point) => point.map(near))));
    const rendition = { renditions: { s1: { w: 6000, h: 4000 } } };
    for (const groups of [[{ visible: false }, {}], [{}, { visible: false }]]) {
      const doc = inGroups(...groups);
      expect(resolveArtboard(doc, env).size).toEqual(bare);
      expect(resolveArtboard(doc, { ...env, ...rendition }).pxPerR).toBe(4000);
      expect(resolveArtboard(doc, env).mockups.frame.spec.id).toBe("canon-eos-r5");
      expect(cameraOf(resolveArtboard(doc, env))).toBe(null);
    }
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

  // U2: a width or a long edge does not make the photo larger than its own pixels.
  describe("never past the photo's own size", () => {
    const NATIVE = { mode: "native" };
    const size = { w: 3, h: 2 };

    it("is what is asked short of it, else the photo's own", () => {
      expect(effectiveScale({ mode: "long-edge", px: 2048 }, size, 1000)).toEqual({ mode: "long-edge", px: 2048 });
      expect(effectiveScale({ mode: "long-edge", px: 3000 }, size, 1000)).toEqual(NATIVE);
      expect(effectiveScale({ mode: "long-edge", px: 8000 }, size, 1000)).toEqual(NATIVE);
      expect(effectiveScale({ mode: "width", px: 2999 }, size, 1000)).toEqual({ mode: "width", px: 2999 });
      expect(effectiveScale({ mode: "width", px: 3000 }, size, 1000)).toEqual(NATIVE);
      expect(effectiveScale({ mode: "long-edge", px: 1999 }, { w: 2, h: 3 }, 1000)).toEqual({ mode: "long-edge", px: 1999 });
      expect(effectiveScale({ mode: "long-edge", px: 3000 }, { w: 2, h: 3 }, 1000)).toEqual(NATIVE);
      expect(effectiveScale(undefined, size, 1000)).toEqual(NATIVE);
      expect(effectiveScale(NATIVE, size, 1000)).toEqual(NATIVE);
    });

    it("is what is asked where the photo's own pixels are not known, and a factor, which only an agent writes", () => {
      expect(effectiveScale({ mode: "long-edge", px: 8000 }, size, null)).toEqual({ mode: "long-edge", px: 8000 });
      expect(effectiveScale({ mode: "factor", k: 3 }, size, 1000)).toEqual({ mode: "factor", k: 3 });
    });

    it("is the layout's px to the R: the photo's own past it", () => {
      // 2.1 × 1.4 R at 4000 px to the R: 8400 × 5600.
      expect(scaled({ mode: "long-edge", px: 8399 }).pxPerR).toBeCloseTo(8399 / 2.1, 9);
      expect(scaled({ mode: "long-edge", px: 8400 }).pxPerR).toBe(4000);
      expect(scaled({ mode: "long-edge", px: 20000 }).pxPerR).toBe(4000);
      expect(scaled({ mode: "width", px: 9000 }).pxPerR).toBe(4000);
      expect(scaled({ mode: "factor", k: 2 }).pxPerR).toBe(8000);
    });

    // truth-10: the very size typed in is a little short of it in R.
    it("is the photo's own at its own long edge typed in: a margin of 0.1 on 3000 × 2000 is 3400", () => {
      const doc = plain({ pad: { top: 0.1, right: 0.1, bottom: 0.1, left: 0.1 } });
      doc.artboards[0].export = { scale: { mode: "long-edge", px: 3400 } };
      const s1 = { w: 3000, h: 2000 };
      const layout = resolveArtboard(doc, { ...env, renditions: { s1 } });
      expect(layout.pxPerR).toBe(2000);
      expect(savedScaleOf(doc, layout, s1)).toEqual(NATIVE);
      expect(savedScaleOf(doc, resolveArtboard(doc, env), s1)).toEqual(NATIVE);
    });

    it("is saved as the layout has it, else as of the pixels given, else as asked", () => {
      const asked = (scale, options) => {
        const doc = plain({ pad: PAD, ...options });
        doc.artboards[0].export = { scale };
        return doc;
      };
      const of = (doc, s1 = S1) => [savedScaleOf(doc, resolveArtboard(doc, { ...env, ...rendition }), s1), savedScaleOf(doc, resolveArtboard(doc, env), s1)];
      expect(of(asked({ mode: "long-edge", px: 2048 }))).toEqual([{ mode: "long-edge", px: 2048 }, { mode: "long-edge", px: 2048 }]);
      expect(of(asked({ mode: "long-edge", px: 9000 }))).toEqual([NATIVE, NATIVE]);
      expect(of(asked({ mode: "width", px: 8400 }))).toEqual([NATIVE, NATIVE]);
      expect(of(asked({ mode: "factor", k: 2 }))).toEqual([{ mode: "factor", k: 2 }, { mode: "factor", k: 2 }]);
      expect(of(asked(NATIVE))).toEqual([NATIVE, NATIVE]);
      // Of a smaller picture of the photo, the photo's own pixels as the layout has them.
      expect(of(asked({ mode: "long-edge", px: 5000 }), { w: 2400, h: 1600 })).toEqual([{ mode: "long-edge", px: 5000 }, NATIVE]);
      const doc = asked({ mode: "long-edge", px: 9000 });
      expect(savedScaleOf(doc, resolveArtboard(doc, env), null)).toEqual({ mode: "long-edge", px: 9000 });
    });

    it("is under a camera's limit: past it, the photo's own (camera-screen, long edge 4096)", () => {
      const tpl = template("camera-screen");
      const doc = framed({ s1: S1, component: componentFromBuiltin(tpl), canvas: { pad: PAD, mockup: tpl.canvas.mockup } });
      const own = resolveArtboard(doc, { ...env, ...rendition });
      const longEdge = Math.max(own.size.w, own.size.h) * own.pxPerR;
      expect(longEdge).toBeLessThan(4096);
      for (const [px, saved] of [[4096, NATIVE], [Math.floor(longEdge) - 1, { mode: "long-edge", px: Math.floor(longEdge) - 1 }]]) {
        doc.artboards[0].export = { scale: { mode: "long-edge", px } };
        const layout = resolveArtboard(doc, { ...env, ...rendition });
        expect(savedScaleOf(doc, layout, S1)).toEqual(saved);
        expect(savedScaleOf(doc, resolveArtboard(doc, env), S1)).toEqual(saved);
        expect(layout.pxPerR).toBeLessThanOrEqual(own.pxPerR);
      }
    });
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
    for (const natural of [{ w: 0, h: 0 }, { w: 1e-300, h: 200 }, { w: 300, h: 1e-300 }]) expect(sizeOfBox(boxIn(sticker({ height: 0.2, natural })).box)).toEqual([near(0.2), near(0.2)]);
  });

  // It is drawn of its ink, which its `natural` is the size of; its source is the file the
  // ink was cut out of. Of no known size it is a square.
  it("is handwriting's by its ink, whatever is decoded", () => {
    const hand = (natural) => createImageLayer({
      id: "k", source: { kind: "file", path: "/raw.png" }, generation: { kind: "handwriting", text: "爱" }, height: 0.2, natural,
      place: pin({ edge: "left", d: 0 }, { edge: "top", d: 0 }),
    });
    for (const pictureSize of [undefined, () => null, () => ({ w: 1536, h: 512 })]) {
      const sizeFor = (natural) => sizeOfBox(resolveArtboard(plain({ artboardChildren: [hand(natural)] }), { ...env, pictureSize }).boxes.k);
      expect(sizeFor({ w: 600, h: 180 })).toEqual([near((0.2 * 600) / 180), near(0.2)]);
      for (const natural of [null, { w: 0, h: 0 }]) expect(sizeFor(natural)).toEqual([near(0.2), near(0.2)]);
    }
  });

  it("is a point for a picture of no size, and for what is on it", () => {
    const place = pin({ edge: "left", d: 0.3 }, { edge: "bottom", d: 0.2 });
    const source = { kind: "library", id: "ab" };
    for (const size of [{ height: 0 }, { width: 0 }, { scale: 0 }, {}, { width: 1e-170 }]) {
      const doc = plain({ pad: PAD, artboardChildren: [
        createImageLayer({ id: "k", source, place, rotation: 20, natural: { w: 3, h: 2 }, ...size, children: [text({ anchor: { u: 0.1, v: 0.9 }, bind: { content: "{camera_model}", from: "driver", resolved: "" } })] }),
        text({ id: "after", place }),
      ] });
      expect(validateDoc(doc, { forWrite: true })).toEqual([]);
      const layout = resolveArtboard(doc, env);
      const at = [near(0.3), near(layout.size.h - 0.2)];
      expect(layout.boxes.k.quad).toEqual([at, at, at, at]);
      expect(layout.boxes.t.quad).toEqual([at, at, at, at]);
      expect(layout.texts).toEqual({ t: "Canon EOS R5" });
      expect(sizeOfBox(layout.boxes.after)).toEqual([near(textSize.w), near(textSize.h)]);
      for (const { matrix } of Object.values(layout.boxes)) expect(matrix.every(Number.isFinite)).toBe(true);
    }
    // Such as an agent's sticker in a margin, and one of the user's.
    const s1 = { w: 6000, h: 4000 };
    const ofAgent = docFromAgentRecipe({ canvas: { pad: { bottom: 0.3 } }, layers: [{ type: "sticker", path: "/a.png", x: 0.5, y: 1.1, scale: 0 }] }, { s1, measure });
    const sticker = placedAt(newPicture({ source: { kind: "file", path: "/a.png" }, natural: { w: 3, h: 2 } }, {}, { id: "layer-0" }), { x: 0.75, y: 1.1 }, { w: 1.5, h: 1.3 }, { width: 0 });
    for (const doc of [ofAgent, plain({ pad: { bottom: 0.3 }, artboardChildren: [sticker] })]) {
      expect(doc.artboards[0].children[1]).toMatchObject({ id: "layer-0", height: 0 });
      expect(validateDoc(doc, { forWrite: true })).toEqual([]);
      const { boxes } = resolveArtboard(doc, env);
      expect(boxes["layer-0"].quad.every(([x, y]) => Math.abs(x - 0.75) < 1e-9 && Math.abs(y - 1.1) < 1e-9)).toBe(true);
    }
  });

  it("is a logo's by the camera's logo", () => {
    const logo = createImageLayer({
      id: "k", source: { kind: "brand-logo", logoRef: { variant: "wordmark", kind: null, strict: false }, bind: "driver" }, height: 0.1,
      place: pin({ edge: "left", d: 0 }, { edge: "top", d: 0 }), natural: { w: 1, h: 1 },
    });
    const { aspect } = registry.byId.get("canon").variants[0];
    // As heavy as the one it was put there as (today's swapLogo, testing/todaysFrame.js).
    const shape = Math.round(aspect * 400) / 400;
    const height = (0.1 * logoHeightFactor(shape)) / logoHeightFactor(1);
    expect(sizeOfBox(boxIn(logo).box)).toEqual([near(height * shape), near(height)]);
    const mine = createImageLayer({ ...logo, source: { kind: "personal-logo", key: "me" } });
    expect(sizeOfBox(boxIn(mine).box)).toEqual([near(0.3), near(0.1)]);
    // The driver's camera's, for one that names no photo.
    const { bind: _bind, ...source } = logo.source;
    expect(boxIn({ ...logo, source }).box).toEqual(boxIn(logo).box);
    expect(needsResources(plain({ artboardChildren: [{ ...logo, source }] }), env).logos).toEqual([expect.objectContaining({ key: "canon:wordmark:#cc0011" })]);
  });

  // It is drawn of its own pixels there, of another camera's too (pasted from its photo).
  it("is a logo's on the photo by what it is drawn of, whichever this camera has", () => {
    const source = { kind: "brand-logo", logoRef: { variant: "wordmark", kind: null, strict: false }, bind: "driver" };
    const logo = (natural, patch) => createImageLayer({ id: "k", source, pixels: { kind: "blob", sha1: "b1" }, anchor: { u: 0.5, v: 0.5 }, scale: 0.2, natural, ...patch });
    const sizeIn = (children, id = "k") => sizeOfBox(resolveArtboard(plain({ pad: PAD, children }), env).boxes[id]);
    for (const patch of [{}, { source: { kind: "personal-logo", key: "me" } }]) {
      expect(sizeIn([logo({ w: 400, h: 400 }, patch)])).toEqual([near(0.3), near(0.3)]);
      expect(sizeIn([createGroup({ id: "g", children: [logo({ w: 400, h: 400 }, patch)] })], "g")).toEqual([near(0.3), near(0.3)]);
    }
    // One that does not say is as large as the one there is.
    const { aspect } = registry.byId.get("canon").variants[0];
    for (const natural of [null, { w: 0, h: 0 }]) expect(sizeIn([logo(natural)])).toEqual([near(0.3), near(0.3 / (Math.round(aspect * 400) / 400))]);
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

  it("is around what is in a group on the photo; what is in it is where it would be without", () => {
    const children = [
      text({ anchor: { u: 0.25, v: 0.5 }, bind: { content: "{camera_model}", from: "driver", resolved: "" } }),
      createImageLayer({ id: "k", source: { kind: "library", id: "ab" }, anchor: { u: 0.6, v: 0.2 }, scale: 0.2, rotation: 30, natural: { w: 300, h: 200 } }),
    ];
    const upright = { pad: PAD };
    const turned = { pad: PAD, geometry: { quarterTurns: 1, freeAngle: 4, normalizedCrop: { x: 0.2, y: 0.2, width: 0.6, height: 0.6 } } };
    for (const more of [upright, turned]) {
      const { boxes: flat, texts } = resolveArtboard(plain({ ...more, children }), env);
      const grouped = plain({ ...more, children: [createGroup({ id: "g", children: [children[0], createGroup({ id: "h", children: [children[1]] })] }), createGroup({ id: "none" })] });
      expect(validateDoc(grouped, { forWrite: true })).toEqual([]);
      const { boxes: { g, h, ...boxes }, ...layout } = resolveArtboard(grouped, env);
      expect(boxes).toEqual(flat);
      expect(layout.texts).toEqual(texts);
      const around = (...ids) => affine.bbox(ids.flatMap((id) => flat[id].quad));
      expect(affine.bbox(h.quad)).toEqual(nearRect(around("k")));
      expect(affine.bbox(g.quad)).toEqual(nearRect(around("t", "k")));
    }
  });

  it("is a point for a group on a picture of no size", () => {
    const place = pin({ edge: "left", d: 0.3 }, { edge: "top", d: 0.2 });
    const sized = (width) => resolveArtboard(plain({ pad: PAD, artboardChildren: [createImageLayer({
      id: "k", source: { kind: "source", sid: "s1" }, place, width, children: [createGroup({ id: "g", children: [text({ anchor: { u: 0.1, v: 0.9 } })] })],
    })] }), env).boxes;
    const { t, g } = sized(0);
    expect(g.quad.map((point) => point.map(near))).toEqual(t.quad.map((point) => point.map(near)));
    expect(affine.bbox(sized(0.5).g.quad).w).toBeGreaterThan(0);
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
    const { boxes } = resolveArtboard(normalizeDoc(fixture.groups).doc, env);
    expect(Object.keys(boxes).sort()).toEqual(["group-1", "group-2", "group-3", "k1", "k2", "photo", "sig", "t1", "t2"]);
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
    expect(wordsIn(bound({ text: "typed once", bind: { content: "{camera_model}", from: "driver" } }), { exif: {} }).texts.t).toBe("typed once");
    // And has the letters of that loaded, not of what else it holds.
    const needed = (child, more) => needsResources(plain({ artboardChildren: [child] }), { ...env, ...more }).fonts.map((layer) => layer.text);
    expect(needed(bound({ text: "", bind: { content: "{camera_model}", from: "driver", resolved: "尼康 Z8" } }), { exif: {} })).toEqual(["尼康 Z8"]);
    expect(needed(bound({ text: "typed once", bind: { content: "{camera_model}", from: "driver" } }), { exif: undefined })).toEqual(["typed once"]);
    expect(needed(bound())).toEqual(["Canon EOS R5"]);
    expect(needed(bound({ bind: null }))).toEqual(["Tokyo 12"]);
  });

  it("is the driver's when it names no photo", () => {
    expect(wordsIn(bound({ bind: { content: "{camera_model}" } })).texts.t).toBe("Canon EOS R5");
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

describe("a camera's logo of one's own", () => {
  const STORED = { w: 480, h: 400 };
  const WIDE = { src: "data:wide", naturalWidth: 1200, naturalHeight: 200 };
  const AS_STORED = { src: "data:stored", naturalWidth: STORED.w, naturalHeight: STORED.h };
  const logo = (patch) => createImageLayer({
    id: "k", source: { kind: "brand-logo", logoRef: { variant: "wordmark", kind: null, strict: false }, bind: "driver" }, height: 0.08,
    place: pin({ edge: "right", d: 0.1 }, { edge: "bottom", d: 0.05 }), natural: STORED, ...patch,
  });
  const laidOut = (nodes, more) => resolveArtboard(plain({ pad: PAD, artboardChildren: [nodes].flat() }), { ...env, logoImage: () => WIDE, ...more });
  const heavy = 0.08 * (logoHeightFactor(6) / logoHeightFactor(1.2));

  it.each([["left", 0.1], ["center", 0.02], ["right", 0.1]])("is the one its photo's camera has, as today's is swapped: as heavy, its %s kept, and its middle up and down", (edge, d) => {
    const node = logo({ place: pin({ edge, d }, { edge: "bottom", d: 0.05 }) });
    const [was, now] = [laidOut(node, { logoImage: () => AS_STORED }), laidOut(node)];
    expect(now.logos).toEqual({ k: { src: "data:wide", natural: { w: 1200, h: 200 }, height: near(heavy) } });
    // swapLogo is of a photo 6 wide and 4 high, so 4 to the R.
    const layer = { x: ((centreOf(was, "k")[0] - PAD.left) * 4) / 6, scale: (sizeOfBox(was.boxes.k)[0] * 4) / 6, naturalWidth: STORED.w, naturalHeight: STORED.h };
    const today = swapLogo({ layer, geom: outputGeometry({ fullW: 6, fullH: 4, pad: PAD }), aspect: 6 });
    expect(sizeOfBox(now.boxes.k)).toEqual([near((today.scale * 6) / 4), near(heavy)]);
    expect(centreOf(now, "k")).toEqual([near((today.x * 6) / 4 + PAD.left), near(centreOf(was, "k")[1])]);
  });

  it("is so when it is turned, by the edge it then has", () => {
    const node = logo({ rotation: 90 });
    const [was, now] = [laidOut(node, { logoImage: () => AS_STORED }), laidOut(node)];
    const rightOf = ({ boxes: { k: { quad } } }) => Math.max(...quad.map(([x]) => x));
    expect(rightOf(now)).toBeCloseTo(rightOf(was), 12);
    expect(centreOf(now, "k")[1]).toBeCloseTo(centreOf(was, "k")[1], 12);
    expect(sizeOfBox(now.boxes.k)).toEqual([near(6 * heavy), near(heavy)]);
  });

  it("is where and as big as it was put, to the last bit, while it is the same one", () => {
    const node = logo({ rotation: 12, height: 0.0713 });
    const { boxes, logos } = laidOut(node, { logoImage: () => AS_STORED });
    expect(boxes).toEqual(laidOut(node, { registry: undefined }).boxes);
    expect(logos).toEqual({ k: { src: "data:stored", natural: STORED, height: 0.0713 } });
  });

  it("is where it is stored where its picture cannot be had, not there where the list of them could not be read, and is told of", () => {
    const lost = { logoImage: () => null, logoError: () => new Error("unread") };
    const lostOf = (node, env) => lostLogosOf(laidOut(node, env), env.logoError);
    const { boxes, logos } = laidOut(logo(), lost);
    expect([boxes, logos]).toEqual([laidOut(logo(), { logoImage: () => AS_STORED }).boxes, { k: { src: undefined, natural: STORED, height: 0.08 } }]);
    expect(lostOf(logo(), lost)).toEqual(["k"]);
    // Also where it has pixels, which may be another logo's; not where it is hidden or may still come.
    expect(lostOf(logo({ pixels: { kind: "asset", sha1: "a".repeat(40), ext: "png" } }), lost)).toEqual(["k"]);
    expect(lostOf(logo({ visible: false }), lost)).toEqual([]);
    expect(lostOf(logo(), { logoImage: () => null })).toEqual([]);
    const list = { registry: { byId: new Map(), match: {} }, areLogosUnread: true };
    expect(laidOut(logo(), list)).toMatchObject({ logos: { k: null }, wantedLogos: { k: null } });
    expect(lostOf(logo(), list)).toEqual(["k"]);
    expect(lostOf(logo({ visible: false }), list)).toEqual([]);
    expect(lostOf(logo(), { ...list, areLogosUnread: false })).toEqual([]);
    // Its brand is known by what the cameras are matched by, where that came and the logos did not.
    expect(lostOf(logo(), { ...list, registry: { ...list.registry, match: { sony: "sony", canon: "canon", apple: "apple" } } })).toEqual(["k"]);
  });

  it("is as it is stored while its picture is not loaded, and while the logos or the photo's EXIF are not at hand", () => {
    const { boxes } = laidOut(logo(), { logoImage: () => AS_STORED });
    const notLoaded = laidOut(logo(), { logoImage: () => null });
    expect(notLoaded.boxes).toEqual(boxes);
    expect(notLoaded.logos).toEqual({ k: { src: undefined, natural: STORED, height: 0.08 } });
    for (const more of [{ registry: undefined }, { exif: undefined }, { exif: {} }]) {
      const layout = laidOut(logo(), more);
      expect(layout.boxes).toEqual(boxes);
      expect(layout.logos).toEqual({});
    }
  });

  it("is not there on a photo whose camera has none, nor in the group it is in", () => {
    const none = { exif: { s1: { make: "Acme Optics", camera_model: "Acme One" } } };
    expect(laidOut([logo(), text({ place: pin() })], none)).toMatchObject({ logos: { k: null }, boxes: { t: expect.anything() } });
    expect(laidOut(logo(), none).boxes).not.toHaveProperty("k");
    const group = createGroup({ id: "g", children: [logo(), text({ place: pin() })] });
    expect(laidOut(group, none).boxes.g).toEqual(laidOut(createGroup({ id: "g", children: [text({ place: pin() })] })).boxes.g);
    expect(laidOut(createGroup({ id: "g", children: [logo()] }), none).boxes).not.toHaveProperty("g");
  });

  it("is of the photo it names", () => {
    const doc = plain({ artboardChildren: [createImageLayer({ id: "second", source: { kind: "source", sid: "s2" }, width: 0.5, place: pin() }), logo({ source: { ...logo().source, bind: "second" } })] });
    doc.sources.s2 = { ...doc.sources.s1 };
    const logosOf = (exif) => resolveArtboard(doc, { ...env, exif: { ...env.exif, s2: exif } }).logos;
    expect(logosOf(EXIF["Sony α7C II"]).k.src).toMatch(/^data:logo,sony:/);
    expect(logosOf({ make: "Acme Optics" })).toEqual({ k: null });
  });

  it("is of its crop's shape, and as wide as it is said to be", () => {
    const cropped = logo({ geometry: geometryFromLegacy({ quarterTurns: 1 }) });
    expect(sizeOfBox(laidOut(cropped).boxes.k)).toEqual([near(heavy / 6), near(heavy)]);
    for (const node of [cropped, { ...cropped, rotation: 30 }]) {
      expect(centreOf(laidOut(node), "k")[1]).toBeCloseTo(centreOf(laidOut(node, { registry: undefined }), "k")[1], 12);
    }
    const { height: _height, ...byWidth } = logo({ width: 0.3 });
    expect(sizeOfBox(laidOut(byWidth).boxes.k)).toEqual([near(0.3), near(0.05)]);
  });

  it("is none of the logos of a template, of mine, or on the photo", () => {
    const mine = logo({ source: { kind: "personal-logo", key: "me" } });
    const { place: _place, ...onPhoto } = logo({ id: "on", scale: 0.1 });
    const doc = plain({ pad: PAD, artboardChildren: [mine], children: [{ ...onPhoto, anchor: { u: 0.5, v: 0.5 }, occlusion: null }] });
    expect(resolveArtboard(doc, env).logos).toEqual({});
    expect(inTemplate("bar-full").layout.logos).toEqual({});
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
        // As if detached, with an id of its own. Those on the photo may be outside it,
        // under a margin.
        const placed = frame.filter((node) => node.place).map((node) => ({ ...node, id: `own-${node.element}` }));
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

  it("over a background made from the photo are black or white by it, when it is the template's own", () => {
    const asked = [];
    const sampleBase = (rect) => { asked.push(rect); return 0.9; };
    const blur = { kind: "derived", from: PHOTO_ID, mode: "blur", blur: 40 };
    const textOn = (id, fill) => {
      asked.length = 0;
      const { doc } = inTemplate(id);
      if (fill) doc.artboards[0].fill = fill;
      return resolveArtboard(doc, { ...env, sampleBase }).resolved.frame.find(({ type }) => type === "text");
    };
    expect(textOn("blur-card")).toMatchObject({ fillColor: "#141414", shadow: true, shadowColor: "#ffffff", autoColor: false });
    expect(asked.length).toBeGreaterThan(0);
    expect(textOn("palette-card", blur)).toMatchObject({ fillColor: "#141414", shadow: true, shadowColor: "#ffffff", autoColor: false });
    // On another kind it is as designed, with the shadow it has on its own.
    expect(textOn("blur-card", { kind: "solid", color: "#ffffff" })).toMatchObject({ fillColor: "#f4f4f4", shadow: true, shadowColor: "#000000", autoColor: true });
    expect(asked).toEqual([]);
    // And of a template designed for another, on one made from the photo.
    for (const fill of [undefined, blur]) {
      expect(textOn("bar-full", fill)).toMatchObject({ fillColor: "#1a1a1a", shadow: false, shadowColor: "#000000", autoColor: true });
      expect(asked).toEqual([]);
    }
    // One over the photo is, on any.
    for (const fill of [undefined, blur, { kind: "solid", color: "#ffffff" }]) {
      expect(textOn("overlay-exif", fill)).toMatchObject({ fillColor: "#141414", shadow: true, shadowColor: "#ffffff", autoColor: false });
    }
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

  it("are of the driver when the instance names no photo", () => {
    const { nodes } = inTemplate("bar-full");
    expect(inTemplate("bar-full", { slots: {} }).nodes).toEqual(nodes);
    const tpl = template("camera-screen");
    const doc = framed({ s1: S1, component: componentFromBuiltin(tpl), canvas: { pad: PAD, mockup: tpl.canvas.mockup }, instance: { slots: {} } });
    expect(resolveArtboard(doc, env).mockups.frame.spec.id).toBe("canon-eos-r5");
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
    // Without one, the template's.
    const { fontFamily } = inTemplate("bar-full").nodes.model;
    expect(inTemplate("bar-full", { overrides: { model: { fontSize: 20 } } }, { ...sony, hasGlyph: (family) => family === fontFamily }).nodes.model.text).toBe("α7C II");
    // What is typed is as it is.
    expect(inTemplate("bar-full", { overrides: { model: { text: "my α" } } }, { hasGlyph: () => false }).nodes.model.text).toBe("my α");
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
    const both = { source: { kind: "personal-logo", key: "me" }, tint: { color: "#b08d57" } };
    expect(inTemplate("bar-full", { overrides: { logo: both } }).nodes.logo).toMatchObject({ ...both, src: "data:logo,me,#b08d57" });
    expect(inTemplate("bar-full", { overrides: { logo: { source: { kind: "library", id: "ab" } } } }).nodes.logo).toBeUndefined(); // not a logo
    // The template's colour goes with its logo.
    const gold = framed({ s1: S1, component: everything, canvas: EVERYTHING.canvas, instance: { overrides: { k: { source: { kind: "personal-logo", key: "me" } } } } });
    expect(resolveArtboard(gold, env).resolved.frame.at(-1)).toMatchObject({ element: "k", src: "data:logo,me,null" });
    // Also where the camera has none.
    const phone = inTemplate("bar-full", { overrides: { logo: { source: { kind: "personal-logo", key: "me" } } } }, { exif: { s1: {} } });
    expect(phone.nodes.logo.src).toBe("data:logo,me,null");
  });

  it("can be another photo's: its words, and its camera's logo", () => {
    const tpl = template("bar-full");
    const sony = EXIF["Sony α7C II"];
    const doc = framed({
      s1: S1, component: componentFromBuiltin(tpl), canvas: canvasOf(tpl),
      instance: { overrides: {
        logo: { source: { kind: "brand-logo", logoRef: { variant: "wordmark", kind: null, strict: false }, bind: "second" } },
        model: { bind: { content: "{camera_model}", from: "second" } },
      } },
      children: [createImageLayer({ id: "second", source: { kind: "source", sid: "s2" }, width: 0.5, place: pin({ edge: "left", d: 0 }, { edge: "top", d: 0 }) })],
    });
    doc.sources.s2 = { ...doc.sources.s1 };
    expect(validateDoc(doc, { forWrite: true })).toEqual([]);
    const asked = [];
    const both = { ...env, exif: { ...env.exif, s2: sony }, label: { s1: LABEL, s2: "SONY" }, logoImage: (need) => { asked.push(need.key); return logoOfNeed(need); } };
    const layout = resolveArtboard(doc, both);
    const nodes = Object.fromEntries(layout.resolved.frame.map((node) => [node.element, node]));
    expect(nodes.model.text).toMatch(/7C II$/);
    const alone = inTemplate("bar-full", { overrides: { logo: { source: { kind: "brand-logo", logoRef: { variant: "wordmark", kind: null, strict: false }, bind: "driver" } } } }, { exif: { s1: sony } });
    expect(nodes.logo).toMatchObject({ name: "SONY", src: alone.nodes.logo.src, natural: alone.nodes.logo.natural });
    const [w, h] = sizeOfBox(layout.boxes["frame/logo"]);
    expect(w / h).toBeCloseTo(nodes.logo.natural.w / nodes.logo.natural.h, 9);
    expect(new Set(asked.filter((key) => key.startsWith("sony:"))).size).toBe(1);
    expect(asked.some((key) => key.startsWith("canon:wordmark"))).toBe(false);
    const needs = needsResources(doc, both);
    expect(needs.logos.map((need) => need.key)).toEqual(expect.arrayContaining(asked));
    // The instance's own for one that names no photo, as in a template's.
    const unnamed = { source: { kind: "brand-logo", logoRef: { variant: "wordmark", kind: null, strict: false } } };
    const named = { source: { ...unnamed.source, bind: "driver" } };
    const logoWith = (logo) => inTemplate("bar-full", { overrides: { logo } }).nodes.logo;
    expect(logoWith(unnamed)).toEqual({ ...logoWith(named), source: unnamed.source });
    expect(needs.fonts.map((layer) => layer.text)).toContain("α7C II");
  });

  it("is not where a wash is: that covers the photo", () => {
    const place = pin({ edge: "left", d: 0 }, { edge: "top", d: 0 });
    const on = FRAME_TEMPLATES.find((tpl) => tpl.canvas.scrim);
    const builtin = framed({ s1: S1, component: componentFromBuiltin(on), canvas: { pad: PAD, bg: null }, instance: { overrides: { scrim: { place, opacity: 12 } } } });
    const saved = savedTemplate();
    const own = framed({ s1: S1, component: componentFromUserTemplate(saved), canvas: { ...saved.canvas, pad: PAD }, instance: { overrides: { l0: { place, opacity: 12 } } } });
    for (const [doc, id] of [[builtin, "frame/scrim"], [own, "frame/l0"]]) {
      expect(validateDoc(doc, { forWrite: true })).toEqual([]);
      const layout = resolveArtboard(doc, env);
      const node = layout.resolved.frame.find((part) => part.id === id);
      expect(node).toMatchObject({ type: "shape", opacity: 12 });
      expect(node).not.toHaveProperty("place");
      expect(layout.boxes[id].quad).toEqual(layout.boxes[PHOTO_ID].quad.map((point) => point.map(near)));
    }
  });

  it("is only what it says itself, whatever an element is called", () => {
    const { nodes } = inTemplate("bar-full");
    const odd = (key) => ({ ...componentFromBuiltin(template("bar-full")), def: { ...template("bar-full"), elements: template("bar-full").elements.map((el) => (el.key === "model" ? { ...el, key } : el)) } });
    for (const key of ["constructor", "toString", "__proto__"]) {
      const doc = framed({ s1: S1, component: odd(key), canvas: canvasOf(template("bar-full")) });
      const [model] = resolveArtboard(doc, env).resolved.frame.filter((node) => node.element === key);
      expect(model).toEqual({ ...nodes.model, id: `frame/${key}`, element: key });
    }
  });

  it("can be gone, and leaves the others where they are", () => {
    const { nodes } = inTemplate("bar-full");
    const { lens: _lens, ...others } = nodes;
    expect(inTemplate("bar-full", { hidden: ["lens", "never"] }).nodes).toEqual(others);
  });
});

describe("a user template's nodes", () => {
  // A template from before it kept every size (the glow, a sticker's shadow).
  const old = () => {
    const tpl = savedTemplate();
    for (const layer of tpl.layers) {
      if (!layer.sizeS) continue;
      delete layer.sizeS.glowBlur;
      if (layer.type === "sticker") delete layer.sizeS;
    }
    delete tpl.layers[1].shadowBlur;
    delete tpl.layers[1].sizeS.shadowBlur;
    return tpl;
  };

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

  it.each([["as it is saved now", savedTemplate()], ["as it was saved before", old()], ["with a ratio", savedTemplate({ aspect: "9:16" })], ["around a camera", savedTemplate({ mockup: SCREEN })]])("are where they are today: %s", (_name, tpl) => {
    for (const s1 of [S1, { w: 3000, h: 4500 }, { w: 5000, h: 2100 }]) {
      for (const [camera, count] of [["Canon R5", 8], ["Sony α7C II", 8], ["Luna Ultra", 8], ["none", 4]]) {
        const compared = bothWays(tpl, { s1, exif: EXIF[camera] });
        expect(compared.differences).toEqual([]);
        expect(compared.count).toBe(count);
      }
    }
  });

  it("keep their template's pins and their own pictures", () => {
    const tpl = savedTemplate();
    const doc = framed({ s1: { w: 3000, h: 4500 }, component: componentFromUserTemplate(tpl), canvas: tpl.canvas });
    const nodes = Object.fromEntries(resolveArtboard(doc, env).resolved.frame.map((node) => [node.element, node]));
    expect(Object.keys(nodes)).toEqual(["l0", "l1", "l2", "l3", "l4", "l5", "l6", "l7"]);
    expect([nodes.l1.autoColor, nodes.l2.autoColor]).toEqual([true, true]);
    expect(nodes.l1.place).toEqual({ ...tpl.layers[1].pin, of: "parent" });
    expect(nodes.l1).toMatchObject({ align: "left", bind: { content: "{camera_model}", from: "driver", resolved: "Canon EOS R5" }, fontSize: near(tpl.layers[1].sizeS.fontSize * 1920) });
    expect(nodes.l2).toMatchObject({ text: "typed α", bind: null });
    expect(nodes.l4).toMatchObject({ source: { kind: "brand-logo", logoRef: { variant: "wordmark", kind: null, strict: false }, bind: "driver" }, tint: { color: "#141414" }, height: tpl.layers[4].heightS });
    expect(nodes.l5).toMatchObject({ source: { kind: "personal-logo", key: "me" }, name: "Me" });
    expect(nodes.l6).toMatchObject({ source: { kind: "library", id: "0123456789012345678901234567890123456789" }, natural: { w: 200, h: 400 }, name: "Cat" });
    expect(nodes.l0).toMatchObject({ type: "shape", shape: "wash", name: "Shade" });
  });

  it("are called by the camera, or by the logo they are", () => {
    const tpl = savedTemplate();
    const swap = { source: { kind: "personal-logo", key: "other" } };
    const doc = framed({ s1: S1, component: componentFromUserTemplate(tpl), canvas: tpl.canvas, instance: { overrides: { l4: swap, l5: { tint: { color: "#ff0000" } } } } });
    const names = (document) => Object.fromEntries(resolveArtboard(document, env).resolved.frame.filter((node) => node.src).map((node) => [node.element, node.name]));
    expect(names(doc)).toEqual({ l4: null, l5: "Me", l7: LABEL });
    expect(names(framed({ s1: S1, component: componentFromUserTemplate(tpl), canvas: tpl.canvas }))).toEqual({ l4: LABEL, l5: "Me", l7: LABEL });
  });

  it("say what the photo does in the letters their font has, and what was typed as it was", () => {
    const tpl = savedTemplate();
    const doc = framed({ s1: S1, component: componentFromUserTemplate(tpl), canvas: tpl.canvas });
    const said = (hasGlyph) => Object.fromEntries(resolveArtboard(doc, envOf(EXIF["Sony α7C II"], { hasGlyph })).resolved.frame.map((node) => [node.element, node.text]));
    expect(said(() => false)).toMatchObject({ l1: "a7C II", l2: "typed α" });
    expect(said((family) => family === tpl.layers[1].fontFamily)).toMatchObject({ l1: "α7C II", l2: "typed α" });
  });

  it("can be changed and hidden like a built-in's", () => {
    const tpl = savedTemplate();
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
    const def = { ...EVERYTHING, elements: EVERYTHING.elements.filter((el) => el.group !== "t") };
    const needs = needsResources(framed({ s1: S1, component: { ...everything, def }, canvas: EVERYTHING.canvas }), env);
    const fonts = needs.fonts.filter((layer) => layer.text === "Canon EOS R5").map(({ fontFamily, fontWeight, italic }) => [fontFamily, fontWeight, italic]);
    expect(fonts).toEqual([[expect.any(String), 400, false], [expect.any(String), 600, true]]);
    expect(fonts[0][0]).not.toBe(fonts[1][0]);
    expect(Math.max(...needs.logos.map((need) => need.heightPx))).toBeGreaterThan(600);
  });

  it("is a line's font as any line above it has it, for when that is all that is left of them", () => {
    const line = (key, more, style) => ({ key, type: "text", group: "g", anchor: { region: "bottom", h: "left", v: "center" }, style, ...more });
    const def = {
      ...EVERYTHING, elements: [
        line("model", { content: "{camera_model}" }, { font: "grotesk", weight: 500, size: 0.02 }),
        line("lens", { content: "{lens_model}" }, { font: "serif", size: 0.02 }),
        line("exif", { type: "exif", fields: ["iso"] }, { font: "mono", weight: 700, size: 0.02 }),
      ],
    };
    const doc = framed({ s1: S1, component: { ...everything, def }, canvas: { ...EVERYTHING.canvas, mockup: SCREEN } });
    const { lens_model: _lens, ...noLens } = EXIF.iPhone;
    const world = envOf(noLens);
    const left = resolveArtboard(doc, world).resolved.frame.filter((node) => node.type === "text");
    expect(left).toMatchObject([{ element: "exif", fontWeight: 700 }]);
    expect(left[0].fontFamily).not.toBe(resolveArtboard(doc, env).resolved.frame.at(-1).fontFamily);
    const fonts = needsResources(doc, world).fonts.filter((layer) => layer.text === "ISO 80").map(({ fontFamily, fontWeight }) => [fontFamily, fontWeight]);
    expect(fonts).toContainEqual([left[0].fontFamily, 700]);
    expect(fonts).toHaveLength(3);
  });

  it("is each of my logos", () => {
    const mine = (key) => createImageLayer({ id: key, source: { kind: "personal-logo", key }, height: 0.1, place: pin({ edge: "left", d: 0 }, { edge: "top", d: 0 }), natural: { w: 1, h: 1 } });
    const needs = needsResources(plain({ artboardChildren: [mine("me"), mine("you"), { ...mine("me"), id: "again" }] }), env);
    expect(needs.logos.map((need) => need.id)).toEqual(["me", "you"]);
  });

  // A sticker's picture is loaded for its shape, which handwriting's own size says.
  it("is a sticker's picture, but not the file handwriting was generated as", () => {
    const source = { kind: "file", path: "/raw.png" };
    const picture = (more) => createImageLayer({ id: "k", source, height: 0.1, place: pin({ edge: "left", d: 0 }, { edge: "top", d: 0 }), natural: { w: 6, h: 2 }, ...more });
    const stickersOf = (node) => needsResources(plain({ artboardChildren: [node] }), env).stickers;
    expect(stickersOf(picture())).toEqual([source]);
    expect(stickersOf(picture({ pixels: { kind: "blob", sha1: "b1" }, generation: { kind: "handwriting", rawPath: "/raw.png" } }))).toEqual([]);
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
      geom: outputGeometry({ fullW: 3000, fullH: 2000 }), pad: {}, bg: null, measure, stickers: [{ id: "a", path: "/s/a.png" }],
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
    expect(keyWith(({ children: [photo] }) => { photo.children[0].name = "x"; photo.children[1].opacity = 10; })).toBe(same);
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

  it("tells handwriting, laid out by its own size, from another picture of the same file, and not one text of it from another", () => {
    const keyOf = (more) => layoutKey(plain({ artboardChildren: [createImageLayer({
      id: "k", source: { kind: "file", path: "/raw.png" }, height: 0.1, place: pin({ edge: "left", d: 0 }, { edge: "top", d: 0 }), natural: { w: 6, h: 2 }, ...more,
    })] }), env);
    const written = keyOf({ generation: { kind: "handwriting", text: "a" } });
    expect(written).not.toBe(keyOf());
    expect(keyOf({ generation: { kind: "handwriting", text: "b" } })).toBe(written);
  });

  it("is that of the camera logos by their version", () => {
    const { doc: bar } = inTemplate("bar-full");
    const mine = withBrandLogos(registry, { canon: "me" }, [{ id: "me", file: "me.png", aspect: 2 }]);
    const [before, after] = [{ ...env, version: 1 }, { ...env, registry: mine, version: 2 }].map((world) => resolveArtboard(bar, world));
    const srcOf = ({ resolved }) => resolved.frame.find((node) => node.element === "logo").src;
    expect(srcOf(after)).not.toBe(srcOf(before));
    expect(after.key).not.toBe(before.key);
  });
});

// ── What the check lets through ──────────────────────────────────────────────

describe("a document that is sound", () => {
  // Every kind of part the layout reads.
  const around = structuredClone(fixture.framed);
  {
    const [board] = around.artboards;
    const [, frame, sig] = board.children;
    around.sources.s2 = structuredClone(around.sources.s1); // without EXIF
    Object.assign(board, { size: { ...board.size, target: "frame", aspect: "4:5" }, export: { scale: { mode: "width", px: 1000 } } });
    const place = () => structuredClone(sig.place);
    const mine = { source: { kind: "personal-logo", key: "me", bind: "driver" }, tint: { color: "#141414" } };
    const row = { exif: { fields: ["iso"], labeled: false, sep: " " }, content: null };
    Object.assign(frame, {
      params: { mockup: { ...SCREEN, exposure: 0, radius: 0 } }, hidden: [],
      overrides: {
        model: { text: "X", rotation: 4, fontFamily: "Outfit", fontWeight: 700, place: place() },
        lens: { bind: { content: "{lens_model}", from: "driver", resolved: "RF" } },
        logo: { height: 0.1, ...structuredClone(mine) },
        row: { bind: structuredClone(row) },
        mark: { natural: { w: 2, h: 1 }, geometry: { angle: 5 } },
      },
    });
    const { def } = around.components["builtin:bar-id@1"];
    def.canvas.scrim = { gradient: { stops: [{ pos: 0, color: "#000000" }, { pos: 1, color: "#000000" }] } };
    def.elements.push(
      { key: "row", type: "exif", fields: ["iso", "aperture"], labeled: true, sep: " ", anchor: { region: "left", h: "center", v: 0.5, dx: 0, dy: 0 }, style: { font: "mono", weight: 400, size: 0.02, tracking: 0, rotation: 90 } },
      { key: "mark", type: "logo", variant: "wordmark", kind: "wordmark", strict: false, color: "#141414", anchor: { region: "full", h: "left", v: "top" }, soloAnchor: { h: "center", v: 0.5 }, style: { size: 0.05, rotation: 0 } },
    );
    Object.assign(sig, { bind: { ...structuredClone(row), from: "driver", resolved: "ISO 1" }, fontFamily: "Outfit", fontWeight: 400 });
    board.children.push(createGroup({ id: "g", children: [
      createImageLayer({ id: "second", source: { kind: "source", sid: "s2" }, width: 0.5, rotation: 3, place: place(), children: [text({ id: "t2", anchor: { u: 0, v: 0 }, lineHeight: 1.1, tracking: 0 })] }),
      createImageLayer({ id: "logo", source: { kind: "brand-logo", logoRef: { variant: "wordmark", id: null }, bind: "driver" }, tint: { color: "#141414" }, height: 0.1, place: place() }),
      createImageLayer({ id: "mine", ...structuredClone(mine), width: 0.1, place: place() }),
      createImageLayer({ id: "sticker", source: { kind: "file", path: "/s.png" }, natural: { w: 200, h: 400 }, width: 0.1, place: place() }),
      text({ id: "elsewhere", bind: { content: "{date}", from: "second", resolved: "2026.12.03" }, place: place() }),
    ] }));
  }
  const inMine = structuredClone(fixture.framed);
  {
    const saved = JSON.parse(JSON.stringify(componentFromUserTemplate(savedTemplate())));
    saved.def.layers[1].fontWeight = "bold";
    saved.def.layers[3].tokenSource = { exif: { fields: ["iso"], labeled: true, sep: " " } };
    saved.def.layers[6].geometry = { ...DEFAULT_GEOMETRY, angle: 5 };
    inMine.components = { [componentId(saved.def)]: saved };
    Object.assign(inMine.artboards[0].children[1], { component: componentId(saved.def), overrides: {}, hidden: [] });
  }
  // Among them what is nothing in words, and numbers others cannot be made of.
  const JUNK = [null, undefined, -1, 1e-170, 1e308, "x", "__proto__", [], {}, { toString: 1, valueOf: 1 }];
  // Measuring puts a font in words, as the editor's does.
  const world = envOf(EXIF["Canon R5"], {
    renditions: { s1: { w: 4000, h: 6000 } },
    measure: (words, font) => measure(words, font) + 0 * `${font.weight} "${font.family}"`.length,
  });
  const lit = { ...world, marginLight: ({ x, y, w, h }) => Math.min(1, Math.max(0, x + y + w + h)) };

  // Every member, at every place.
  function* changedOnce(value) {
    const paths = [];
    const collect = (part, path) => {
      if (part === null || typeof part !== "object") return;
      for (const key of Object.keys(part)) {
        paths.push([...path, key]);
        collect(part[key], [...path, key]);
      }
    };
    collect(value, []);
    for (const path of paths) {
      for (const junk of JUNK) {
        const doc = structuredClone(value);
        path.slice(0, -1).reduce((part, key) => part[key], doc)[path.at(-1)] = junk;
        yield [`${path.join(".")} = ${JSON.stringify(junk)}`, doc];
      }
    }
  }
  const unlaid = (layout) => {
    const found = [];
    JSON.stringify(layout, (key, value) => { if (typeof value === "number" && !Number.isFinite(value)) found.push(key); return value; });
    return found;
  };

  it.each([["around a camera", around], ["in a template of the user's", inMine], ["of a collage", fixture.collage]])("is laid out, whatever is in it; one to write, in numbers: %s", (_name, doc) => {
    expect(validateDoc(doc, { forWrite: true })).toEqual([]);
    const wrong = [];
    let written = 0;
    for (const [what, changed] of changedOnce(doc)) {
      const { doc: read } = normalizeDoc(changed);
      if (validateDoc(read).length) continue;
      try {
        const layout = resolveArtboard(read, world);
        needsResources(read, world);
        withColors(read, layout, lit);
        sampledBoard(read, layout);
        if (validateDoc(read, { forWrite: true }).length) continue;
        written += 1;
        wrong.push(...unlaid(layout).map((key) => `${what}: ${key}`));
      } catch (error) {
        wrong.push(`${what}: ${error.message}`);
      }
    }
    expect(wrong).toEqual([]);
    expect(written).toBeGreaterThan(500);
  }, 30_000); // some thousand documents

  it.each([
    ["a size of another mode", (d) => { d.artboards[0].size = { mode: "infinite" }; }],
    ["a size of another mode with margins, a ratio and a target of its own", (d) => { d.artboards[0].size = { mode: "infinite", pad: { top: "10%" }, aspect: { w: "x", h: {} }, target: { toString: 1 } }; }],
    ["no photo to hug in it", (d) => { Object.assign(d.artboards[0], { size: { mode: "infinite" }, driver: null }); }],
    ["no photo to hug in a size with a ratio of its own", (d) => { Object.assign(d.artboards[0], { size: { mode: "infinite", aspect: { w: { toString: 1 }, h: 1 } }, driver: null }); }],
    ["a photo from nowhere", (d) => { delete d.artboards[0].children[0].source; }],
    ["a sticker from nowhere", (d) => { d.artboards[0].children[0].children[1].source = null; }],
    ["a template's logo the user took from nowhere", (d) => { d.artboards[0].children[1].overrides.logo = { source: { kind: "cloud", bind: { toString: 1 } }, tint: { color: "#141414" } }; }],
    ["a node of another type", (d) => { d.artboards[0].children.push({ id: "v", type: "video", blend: "normal" }, { id: "w", type: "__proto__", blend: "normal" }, { id: "x", type: { toString: 1 }, blend: "normal" }); }],
    ["a group of another kind, without anything in it", (d) => { d.artboards[0].children.push({ id: "g", type: "group", kind: "boolean" }); }],
    ...["frame-builtin@2", "constructor", "toString", "__proto__"].map((format) => [`a template of format ${format}`, (d) => { Object.assign(d.components["builtin:bar-id@1"], { format, def: null }); }]),
    ["a text bound to what is no list", (d) => { d.artboards[0].children[2].bind = { exif: { fields: { 0: "iso" } }, from: "driver", resolved: "" }; }],
    ["a text bound to fields there are none of", (d) => { d.artboards[0].children[2].bind = { exif: { fields: ["flash", "__proto__"] }, from: "driver", resolved: "" }; }],
    ["a template's row of what is no list", (d) => { d.components["builtin:bar-id@1"].def.elements.push({ key: "row", type: "exif", fields: { 0: "iso" } }, { key: "row2", type: "exif", fields: ["constructor", "iso"] }); }],
    ["an export of another kind", (d) => { d.artboards[0].export.scale = { mode: "megapixels", mp: 12 }; }],
  ])("but for what this app does not know is laid out as far as it is known: %s", (_what, change) => {
    const raw = structuredClone(fixture.framed);
    change(raw);
    const { doc, readOnly } = normalizeDoc(raw);
    expect(readOnly).not.toBeNull();
    expect(validateDoc(doc)).toEqual([]);
    const layout = resolveArtboard(doc, env);
    expect(layout.size.w).toBeGreaterThan(0);
    expect(layout.size.h).toBeGreaterThan(0);
    expect(() => needsResources(doc, env)).not.toThrow();
  });

  it("but for how its artboard is sized hugs its photo", () => {
    const { pad: _pad, aspect: _aspect, ...bare } = fixture.framed.artboards[0].size;
    const raw = structuredClone(fixture.framed);
    raw.artboards[0].size = { ...bare, mode: "infinite" };
    const { doc } = normalizeDoc(raw);
    const { size, photo, resolved } = resolveArtboard(doc, env);
    expect(size).toEqual({ w: photo.box.w, h: photo.box.h });
    expect(resolved.frame.map((node) => node.element)).toEqual(["model", "logo"]);
  });

  it("of which a template leaves things out: there are none of them", () => {
    const without = (change) => {
      const doc = structuredClone(fixture.framed);
      change(doc.components["builtin:bar-id@1"], doc);
      expect(validateDoc(doc, { forWrite: true })).toEqual([]);
      expect(() => needsResources(doc, env)).not.toThrow();
      return resolveArtboard(doc, env).resolved.frame.map((node) => node.element);
    };
    expect(without(() => {})).toEqual(["model", "logo"]);
    expect(without(({ def }) => { def.elements = null; })).toEqual([]);
    expect(without(({ def }) => { delete def.elements; })).toEqual([]);
    expect(without((component) => { component.def = {}; })).toEqual([]);
    expect(without(({ def }) => { delete def.elements[0].anchor; def.elements[2].anchor = null; })).toEqual(["model", "logo"]);
    expect(without((component) => { Object.assign(component, { format: "frame-user@1", def: { canvas: {} } }); })).toEqual([]);
    expect(without((component) => { Object.assign(component, { format: "frame-user@1", def: { layers: null } }); })).toEqual([]);
  });
});

// R5's C4b (audit R5D-14): one rule for the source a bound text reads, the layout's and the
// attached texts' (boardLayout.js attachedWordsOf).
describe("boundSidOf", () => {
  it("is the driver's for none or \"driver\", the image's of its id, and none without sids", () => {
    const sids = { photo: "s1", other: "s2" };
    expect([undefined, "driver", "photo", "other", "gone"].map((from) => boundSidOf(from, "photo", sids))).toEqual(["s1", "s1", "s1", "s2", undefined]);
    expect(boundSidOf("other", "photo", undefined)).toBe(undefined);
  });
});
