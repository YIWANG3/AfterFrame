import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import fixture from "../../../../shared/fixtures/edit-document.json";
import { createGroup, normalizeDoc, stableHash, validateDoc } from "../../../../shared/editDocument.mjs";
import { affine } from "../../../../shared/editGeometry.mjs";
import { FRAME_TEMPLATES } from "../frameTemplates";
import { hasPad } from "../imageMath";
import { readableLogoColor, readableTextColor } from "../logoPlacement";
import { MOCKUPS } from "../mockups";
import { BASE_STATE, cloneState } from "../state/editorStateModel";
import { createDefaultLayer, createOverlayLayer, createStickerLayer } from "../textState";
import { resolveArtboard } from "./layout";
import { docFromLegacy, legacyFromDoc } from "./legacy";
import {
  EXIF, MOCKUP_CHOICES, SCREEN, differences, envOf, inR, s1Of, savedTemplate, stubbedDocument, todaysBuiltin, todaysUser, withLogoShadow,
  withMockup,
} from "./testing/todaysFrame";

beforeAll(() => { vi.stubGlobal("document", stubbedDocument()); });
afterAll(() => vi.unstubAllGlobals());

const builtin = (id) => FRAME_TEMPLATES.find((tpl) => tpl.id === id);
const copy = (value) => JSON.parse(JSON.stringify(value));
const CANON = EXIF["Canon R5"];

function blobStore() {
  const kept = new Map();
  return {
    kept,
    put: (dataUrl) => { const key = stableHash(dataUrl); kept.set(key, dataUrl); return key; },
    get: (key) => kept.get(key),
  };
}

// A photo of `s1` as the editor has it: shown `width` × `height`, cropped to
// `crop` of that (in px), which is what a template is laid out on.
function preview(s1, { width = s1.w, height = s1.h, crop = null } = {}) {
  return {
    s1,
    view: { width, height, crop: crop && { x: crop.x / width, y: crop.y / height, width: crop.w / width, height: crop.h / height } },
    base: crop ? { width: crop.w, height: crop.h } : { width, height },
  };
}
const REAL = preview({ w: 1471, h: 2200 });
const TINY = preview({ w: 1471, h: 2200 }, { crop: { x: 440, y: 880, w: 121, h: 114 } });
const SHRUNK = preview({ w: 4000, h: 6000 }, { width: 1467, height: 2200 });
const EXACT = preview(s1Of([3, 2]));

const bareCanvas = { ...BASE_STATE.canvas, pad: { ...BASE_STATE.canvas.pad } };

// What applying the template leaves in the editor: the canvas and the layers.
function applied(tpl, { view, base }, { exif = CANON, luminance = null } = {}) {
  if (tpl.kind === "layers") {
    const { layers } = todaysUser(tpl, { view, exif });
    const { pad, bg, aspect, photo, mockup = null } = tpl.canvas;
    return { canvas: { ...bareCanvas, pad, bg, aspect: aspect ?? null, photo, mockup }, layers };
  }
  const { canvas: { pad, bg, aspect = null, photo = null, mockup }, layers } = todaysBuiltin(tpl, { view, base, exif, luminance });
  return { canvas: { ...bareCanvas, pad, bg, aspect, photo, mockup }, layers };
}

// The document of an edit, its one instance (if any), and how to get back.
function documentOf({ canvas = bareCanvas, layers = [], state = {}, depth = null }, { s1, view, base }, { exif = CANON, env = envOf(exif), userTemplates = [], blobs = blobStore() } = {}) {
  const editorState = { ...cloneState(BASE_STATE), ...state, canvas };
  const doc = docFromLegacy({ editorState, layers, depth }, {
    normalizedCrop: view.crop, s1, blobs, env, userTemplates, layoutShort: Math.min(base.width, base.height),
  });
  const [board] = doc.artboards;
  const layout = resolveArtboard(doc, env);
  return {
    doc, board, layout, blobs,
    photo: board.children[0],
    frame: board.children.find((node) => node.type === "instance") ?? null,
    nodes: board.children.slice(1).filter((node) => node.type !== "instance"),
    back: (more) => legacyFromDoc(doc, { s1, blobs, layout, ...more }),
  };
}

const framedIn = (tpl, where, { exif, change = (layers) => layers, canvas: more, ...options } = {}) => {
  const today = applied(tpl, where, { exif, luminance: options.luminance });
  return documentOf({ canvas: { ...today.canvas, ...more }, layers: change(today.layers) }, where, { exif, userTemplates: [tpl].filter((t) => t.kind === "layers"), ...options });
};
// A change to the layer of one element.
const changing = (key, patch) => (layers) => layers.map((layer) => (layer.presetKey === key ? { ...layer, ...(typeof patch === "function" ? patch(layer) : patch) } : layer));
const changesIn = ({ frame: { overrides, hidden } }) => ({ overrides, hidden });

// In px of the photo as it is shown, between where a layer is and where it was.
const apart = (a, b, { view }) => Math.hypot((a.x - b.x) * view.width, (a.y - b.y) * view.height);

describe.each(FRAME_TEMPLATES.map((tpl) => [tpl.id, tpl]))("a template that was only put on: %s", (id, tpl) => {
  it("leaves nothing but its instance: no changes, nothing hidden", () => {
    for (const [name, where] of Object.entries({ REAL, TINY, SHRUNK, EXACT })) {
      for (const choice of Object.keys(MOCKUP_CHOICES)) {
        for (const [camera, exif] of Object.entries(EXIF)) {
          const at = `${name}, ${choice}, ${camera}`;
          const today = applied(withMockup(tpl, choice), where, { exif });
          const made = documentOf(today, where, { exif });
          expect(made.nodes, at).toEqual([]);
          expect(made.photo.children, at).toEqual([]);
          // With no words for any of its lines, all that is left is the canvas: an
          // empty frame, or a camera.
          const plain = { screen: "builtin:camera-screen-plain@1", stack: "builtin:camera-screen-stack-plain@1" }[today.canvas.mockup?.layout];
          const component = today.layers.length ? `builtin:${id}@1` : plain;
          expect(Object.keys(made.doc.components), at).toEqual(component ? [component] : []);
          expect(made.frame?.component, at).toBe(component);
          if (component) expect(changesIn(made), at).toEqual({ overrides: {}, hidden: [] });
          expect(made.board.size.target, at).toBe(today.canvas.mockup ? "frame" : "photo");
          const counts = made.layout.resolved.frame?.length ?? 0;
          expect(counts, at).toBe(today.layers.length);
        }
      }
    }
  });

  it("whatever colour its words over the photo came to", () => {
    for (const luminance of [0.1, 0.9]) {
      const made = framedIn(tpl, REAL, { luminance });
      if (made.frame) expect(changesIn(made)).toEqual({ overrides: {}, hidden: [] });
    }
  });

  it("comes back as the layers it was", () => {
    for (const [camera, exif] of Object.entries(EXIF)) {
      const today = applied(tpl, EXACT, { exif });
      const made = documentOf(today, EXACT, { exif });
      const { state, layers, normalizedCrop } = made.back();
      const where = { view: EXACT.view, pad: made.layout.pad };
      const strip = ({ logoRef, ...layer }) => ({ ...inR(layer, where), logoRef });
      // With the shadow the document gives a logo on the photo (withLogoShadow).
      const expected = today.layers.map(strip).map((layer) => withLogoShadow(layer, tpl, made.layout.size.w));
      expect(differences(layers.map(strip), expected), camera).toEqual([]);
      expect(layers.map(({ fromPreset, presetId, zPosition }) => ({ fromPreset, presetId, zPosition })))
        .toEqual(today.layers.map(({ type }) => ({ fromPreset: true, presetId: id, zPosition: type === "overlay" ? undefined : 1 })));
      expect(normalizedCrop).toBeNull();
      const { bg, ...canvas } = today.canvas;
      expect(state.canvas).toEqual({ ...canvas, bg: bg.mode ? bg : { ...bg, mode: "solid" } });
    }
  });
});

describe("a layer of the template the user changed", () => {
  const inBar = (change, options) => framedIn(builtin("bar-id"), SHRUNK, { change, ...options });
  const overridesOf = (change, options) => inBar(change, options).frame.overrides;
  const layerIn = (made, key) => made.back().layers.find((layer) => layer.presetKey === key);
  let bar;
  beforeAll(() => { bar = applied(builtin("bar-id"), SHRUNK).layers; });
  const barLayer = (key) => bar.find((layer) => layer.presetKey === key);

  it("other words: only those, at the side they are at", () => {
    const { tokenSource: _dropped, ...typed } = { ...barLayer("model"), text: "Shot on my R5" };
    const made = inBar((layers) => layers.map((layer) => (layer.presetKey === "model" ? typed : layer)));
    expect(changesIn(made)).toEqual({ overrides: { model: { text: "Shot on my R5" } }, hidden: [] });
    const left = (node) => made.layout.boxes[node].quad[0][0];
    expect(left("frame/model")).toBeCloseTo(left("frame/lens"), 9);
    expect(layerIn(made, "model")).toMatchObject({ text: "Shot on my R5" });
    expect(layerIn(made, "model").tokenSource).toBeUndefined();
    // The photo's own words, typed, no longer change with the photo.
    expect(overridesOf(changing("model", { tokenSource: undefined }))).toEqual({ model: { text: "Canon EOS R5" } });
  });

  it("words from somewhere else of the photo", () => {
    const made = inBar(changing("model", { text: "RF50mm F1.2 L USM", tokenSource: { content: "{lens_model}" } }));
    expect(made.frame.overrides).toEqual({ model: { bind: { content: "{lens_model}", from: "driver" } } });
    expect(layerIn(made, "model")).toMatchObject({ text: "RF50mm F1.2 L USM", tokenSource: { content: "{lens_model}" } });
  });

  it("no change of what the photo says: a name that has changed since is not typed", () => {
    expect(overridesOf(changing("model", { text: "The old name of this camera" }))).toEqual({});
  });

  it("another colour: only that", () => {
    expect(overridesOf(changing("model", { fillColor: "#d01010" }))).toEqual({ model: { fillColor: "#d01010" } });
    expect(overridesOf(changing("lens", { fillMode: "gradient", gradientTo: "#00ff00" }))).toEqual({ lens: { fillMode: "gradient", gradientTo: "#00ff00" } });
  });

  it("no colour the app chose by itself", () => {
    for (const fillColor of ["#f4f4f4", "#1a1a1a"]) expect(overridesOf(changing("model", { fillColor })), fillColor).toEqual({});
    for (const fillColor of ["#b8b8b8", "#6e6e6e"]) expect(overridesOf(changing("lens", { fillColor })), fillColor).toEqual({});
    for (const color of ["#ffffff", "#141414"]) expect(overridesOf(changing("logo", ({ logoRef }) => ({ logoRef: { ...logoRef, color } }))), color).toEqual({});
    // The quiet line's grey on the other line is the user's.
    expect(overridesOf(changing("model", { fillColor: "#b8b8b8" }))).toEqual({ model: { fillColor: "#b8b8b8" } });
    // And so are the ones it has for words over a photo.
    expect(overridesOf(changing("model", { fillColor: "#ffffff" }))).toEqual({ model: { fillColor: "#ffffff" } });
    // Over the photo, black and white, and the shadow of the other.
    const over = (patch) => framedIn(builtin("overlay-exif"), REAL, { change: (layers) => layers.map((layer) => (layer.type === "text" ? { ...layer, ...patch } : layer)) }).frame.overrides;
    expect(over({ fillColor: "#141414", shadowColor: "#ffffff" })).toEqual({});
    expect(over({ fillColor: "#ffffff", shadowColor: "#000000" })).toEqual({});
    expect(Object.values(over({ fillColor: "#ffcc00", shadowColor: "#300000" }))[0]).toEqual({ fillColor: "#ffcc00", shadowColor: "#300000" });
  });

  it("dragged: only where it is now, and there it is", () => {
    for (const [dx, dy] of [[0.2, 0], [-0.03, -0.02], [0.002, 0], [0, -0.4]]) {
      for (const key of ["model", "lens", "logo"]) {
        const moved = { x: barLayer(key).x + dx, y: barLayer(key).y + dy };
        const made = inBar(changing(key, moved));
        expect(Object.keys(made.frame.overrides), key).toEqual([key]);
        expect(Object.keys(made.frame.overrides[key])).toEqual(["place"]);
        expect(apart(layerIn(made, key), moved, SHRUNK)).toBeLessThan(1e-6);
      }
    }
    // Into the photo: still the template's, as it is today.
    const onPhoto = inBar(changing("model", { x: 0.5, y: 0.5 }));
    expect(onPhoto.nodes).toEqual([]);
    expect(onPhoto.frame.overrides.model.place).toEqual({ h: { edge: "center", d: expect.closeTo(0, 9) }, v: expect.objectContaining({ edge: expect.any(String) }), of: "parent" });
  });

  it("bigger: that, and where its side would not keep it", () => {
    const grown = { fontSize: barLayer("model").fontSize * 1.5 };
    const made = inBar(changing("model", grown));
    expect(Object.keys(made.frame.overrides.model)).toEqual(["fontSize", "place"]);
    expect(layerIn(made, "model").fontSize).toBeCloseTo(grown.fontSize, 6);
    expect(apart(layerIn(made, "model"), barLayer("model"), SHRUNK)).toBeLessThan(1e-6);
    // What is centred grows about its centre.
    const centred = framedIn(builtin("border-stack"), SHRUNK, { change: changing("model", ({ fontSize }) => ({ fontSize: fontSize * 1.5 })) });
    expect(Object.keys(centred.frame.overrides.model)).toEqual(["fontSize"]);
  });

  it("turned, fainter, with a glow: what of its style is another", () => {
    const made = inBar(changing("lens", { rotation: -4, opacity: 60, glow: true, glowBlur: 48, bgMode: "solid" }));
    const { place: _place, ...style } = made.frame.overrides.lens;
    expect(style).toMatchObject({ rotation: -4, opacity: 60, glow: true, bgMode: "solid", glowBlur: expect.any(Number) });
    expect(Object.keys(style).sort()).toEqual(["bgMode", "glow", "glowBlur", "opacity", "rotation"]);
    expect(layerIn(made, "lens")).toMatchObject({ rotation: -4, opacity: 60, glow: true, bgMode: "solid", glowBlur: expect.closeTo(48, 6) });
  });

  it("the size of a logo, its shadow and its colour", () => {
    expect(Object.keys(overridesOf(changing("logo", ({ scale }) => ({ scale: scale * 2 }))).logo)).toEqual(["height", "place"]);
    expect(Object.keys(overridesOf(changing("logo", { shadow: true, shadowBlur: 40 })).logo).sort()).toEqual(["shadow", "shadowBlur"]);
    const gold = inBar(changing("logo", ({ logoRef }) => ({ logoRef: { ...logoRef, color: "#b08d57" } })));
    expect(gold.frame.overrides).toEqual({ logo: { tint: { color: "#b08d57" } } });
    expect(layerIn(gold, "logo").logoRef.color).toBe("#b08d57");
    // On a template that tints it, its own colours are a source without a tint.
    const own = framedIn(builtin("margin-gold"), SHRUNK, { change: changing("logo", ({ logoRef }) => ({ logoRef: { ...logoRef, color: null } })) });
    expect(own.frame.overrides).toEqual({ logo: { source: { kind: "brand-logo", logoRef: { variant: "wordmark", kind: null, strict: false }, bind: "driver" } } });
    expect(layerIn(own, "logo").logoRef.color).toBeNull();
  });

  it("another logo in its place, as big as it is now", () => {
    const mine = { source: "personal", id: "me", color: "#141414" };
    const made = inBar(changing("logo", { logoRef: mine, stickerPath: "data:bigger", naturalWidth: 600, naturalHeight: 200 }));
    expect(made.frame.overrides.logo).toMatchObject({ source: { kind: "personal-logo", key: "me" }, tint: { color: "#141414" } });
    expect(Object.keys(made.frame.overrides.logo)).toEqual(["source", "tint", "height"]);
    const back = layerIn(made, "logo");
    expect(back).toMatchObject({ logoRef: mine, naturalWidth: 300, naturalHeight: 100 });
    expect(back.scale).toBeCloseTo(barLayer("logo").scale, 9);
    expect(apart(back, barLayer("logo"), SHRUNK)).toBeLessThan(2); // a pixel or two is the preview's

    // As high as the logo it stands in for, where the template makes this one higher.
    const asHigh = inBar(changing("logo", ({ scale, naturalWidth, naturalHeight }) => ({
      logoRef: mine, stickerPath: "data:b", naturalWidth: 300, naturalHeight: 100, scale: (scale * naturalHeight * 3) / naturalWidth,
    })));
    expect(Object.keys(asHigh.frame.overrides.logo)).toContain("height");
    const { scale, naturalWidth, naturalHeight } = barLayer("logo");
    expect(layerIn(asHigh, "logo").scale).toBeCloseTo((scale * naturalHeight * 3) / naturalWidth, 9);

    const mark = { variant: "wordmark", kind: null, strict: false, color: null, scope: "brand" };
    const { overrides } = inBar(changing("logo", { logoRef: mark })).frame;
    expect(overrides.logo.source).toEqual({ kind: "brand-logo", logoRef: { variant: "wordmark", kind: null, strict: false, scope: "brand" }, bind: "driver" });
    expect(overrides.logo.tint).toBeUndefined();
  });

  it("deleted: hidden. A line the photo never had is not", () => {
    const without = (...keys) => (layers) => layers.filter((layer) => !keys.includes(layer.presetKey));
    expect(changesIn(inBar(without("lens")))).toEqual({ overrides: {}, hidden: ["lens"] });
    expect(changesIn(inBar(without("model", "logo")))).toEqual({ overrides: {}, hidden: ["model", "logo"] });
    const noLens = inBar((layers) => layers, { exif: EXIF["Ricoh GR"] });
    expect(noLens.back().layers.some((layer) => layer.presetKey === "lens")).toBe(false);
    expect(changesIn(noLens)).toEqual({ overrides: {}, hidden: [] });
    // Only the wash is left of one over the photo.
    const scrim = framedIn(builtin("overlay-exif"), REAL, { change: (layers) => layers.filter((layer) => layer.presetKey === "scrim") });
    expect(scrim.frame.hidden.length).toBeGreaterThan(0);
    expect(scrim.back().layers.map((layer) => layer.presetKey)).toEqual(["scrim"]);
  });

  it("emptied of its words: still the template's, without any", () => {
    const made = inBar((layers) => layers.map((layer) => (layer.presetKey === "lens" ? { ...layer, text: "", tokenSource: undefined } : layer)));
    expect(changesIn(made)).toEqual({ overrides: { lens: { text: "" } }, hidden: [] });
    expect(made.nodes).toEqual([]);
    expect(made.back().layers.find((layer) => layer.presetKey === "lens")).toMatchObject({ text: "" });
  });

  it("emptied of its words, the first line of a group: the others are the user's as they were", () => {
    const empty = { text: "", tokenSource: undefined };
    const others = { "border-stack": "lens", "bar-id": "lens", "text-margin": "exif", "camera-screen-stack": "exif" };
    for (const [id, other] of Object.entries(others)) {
      const made = framedIn(builtin(id), REAL, { change: changing("model", empty) });
      expect(changesIn(made), id).toEqual({ overrides: { model: { text: "" } }, hidden: [] });
      expect(made.nodes, id).toEqual([]);
      // And again, of the layers it comes back as.
      const { state, layers } = made.back();
      const again = documentOf({ canvas: state.canvas, layers }, REAL);
      expect(changesIn(again), id).toEqual({ overrides: { model: { text: "" } }, hidden: [] });

      // What is in the look of the line that is empty is the user's doing.
      const model = applied(builtin(id), REAL).layers.find((layer) => layer.presetKey === "model");
      const look = { fontSize: model.fontSize, fillColor: model.fillColor };
      const inItsLook = framedIn(builtin(id), REAL, { change: (layers) => changing("model", empty)(changing(other, look)(layers)) });
      const kept = inItsLook.frame.overrides[other];
      expect(kept, id).toMatchObject({ fillColor: model.fillColor, fontSize: expect.any(Number) });
      expect(inItsLook.back().layers.find((layer) => layer.presetKey === other).fontSize, id).toBeCloseTo(model.fontSize, 6);
      expect(Object.keys(inItsLook.frame.overrides).sort(), id).toEqual(["model", other].sort());
    }
  });

  it("bound to what the photo has not: no words either", () => {
    const bound = { text: "", tokenSource: { content: "{date}" } };
    const made = framedIn(builtin("text-margin"), REAL, { exif: EXIF["Ricoh GR"], change: changing("model", bound) });
    expect(changesIn(made)).toEqual({ overrides: {}, hidden: ["model"] });
    expect(made.nodes).toMatchObject([{ type: "text", bind: { content: "{date}", from: "driver" } }]);
  });

  it("on another background than the template's: none of the colours the app gave it there", () => {
    const backgrounds = { white: [{ mode: "solid", color: "#ffffff" }, 1], black: [{ mode: "solid", color: "#000000" }, 0], blur: [{ mode: "blur", blur: 40 }, null] };
    for (const id of ["palette-card", "blur-card", "blur-story", "palette-45", "bar-id", "border-stack", "text-margin"]) {
      const tpl = builtin(id);
      for (const luminance of [0.1, 0.9]) {
        for (const [name, [bg, given]] of Object.entries(backgrounds)) {
          const at = `${id}, ${luminance}, ${name}`;
          const light = given ?? luminance;
          // As they were, in colours that read on it (adaptFrameColors)…
          const adapted = (layers) => layers.map((layer) => {
            if (layer.logoRef) return { ...layer, logoRef: { ...layer.logoRef, color: readableLogoColor(layer.logoRef.color, light) ?? layer.logoRef.color } };
            return { ...layer, fillColor: readableTextColor(layer.fillColor, light) ?? layer.fillColor };
          });
          const kept = framedIn(tpl, REAL, { luminance, change: adapted, canvas: { bg } });
          expect(changesIn(kept), at).toEqual({ overrides: {}, hidden: [] });
          // … or laid out again on it (relayoutCanvas).
          const anew = framedIn({ ...tpl, canvas: { ...tpl.canvas, bg } }, REAL, { luminance, change: adapted });
          expect(changesIn(anew), at).toEqual({ overrides: {}, hidden: [] });
          // The user's own is.
          const own = framedIn(tpl, REAL, { luminance, change: (layers) => adapted(layers).map((layer) => (layer.type === "text" ? { ...layer, fillColor: "#d01010", opacity: 40 } : layer)), canvas: { bg } });
          for (const override of Object.values(own.frame.overrides)) expect(override, at).toEqual({ fillColor: "#d01010", opacity: 40 });
          expect(Object.keys(own.frame.overrides), at).toEqual(adapted(applied(tpl, REAL).layers).filter((layer) => layer.type === "text").map((layer) => layer.presetKey));
        }
      }
    }
  });

  it("a shadow taken off, and black or white for a text that is neither by itself", () => {
    const texts = (patch) => (layers) => layers.map((layer) => (layer.type === "text" ? { ...layer, ...patch } : layer));
    const changesOf = (tpl, patch, options) => Object.values(framedIn(tpl, REAL, { change: texts(patch), ...options }).frame.overrides);
    const white = { canvas: { bg: { mode: "solid", color: "#ffffff" } } };
    // Where it has a shadow whenever it was laid out, one without is the user's.
    for (const id of ["overlay-exif", "blur-card"]) {
      const without = changesOf(builtin(id), { shadow: false }, { luminance: 0.1 });
      expect(without.length, id).toBeGreaterThan(0);
      for (const change of without) expect(change, id).toEqual({ shadow: false });
    }
    for (const change of changesOf(builtin("overlay-exif"), { shadow: false }, white)) expect(change).toEqual({ shadow: false });
    expect(changesOf(builtin("blur-card"), { shadow: false }, white)).toEqual([]);
    expect(changesOf(builtin("bar-id"), { shadow: true })).toContainEqual({ shadow: true });
    // A template of the user's says itself what its texts are, on any background.
    const mine = savedTemplate();
    const blur = { canvas: { bg: { mode: "blur", blur: 40 } } };
    const asIs = framedIn(mine, REAL, blur).frame;
    expect(asIs.overrides).toEqual({});
    for (const change of changesOf(mine, { shadow: true, fillColor: "#ffffff" }, blur)) expect(change.shadow).toBe(true);
    expect(changesOf(mine, { fillColor: "#141414" }, blur)).toContainEqual({ fillColor: "#141414" });
  });

  it("no pixels of the template's are kept for it", () => {
    const made = framedIn(builtin("border-stack"), REAL);
    expect(made.layout.resolved.frame.some((node) => node.src)).toBe(true);
    expect(made.blobs.kept.size).toBe(0);
    expect(changesIn(framedIn(builtin("border-stack"), REAL, { blobs: null }))).toEqual({ overrides: {}, hidden: [] });
    // Those of a node are.
    const other = framedIn(builtin("border-stack"), REAL, { change: changing("logo", { fromPreset: false }) });
    expect([...other.blobs.kept.keys()]).toEqual([other.nodes[0].pixels.sha1]);
  });

  // Today's editor gave a template's logo on the photo no shadow; the document gives it
  // the frame renderer's (R2's C8). An edit of before has it once it is opened.
  it("a logo on the photo: the template's shadow where it had none, the user's own where it had one", () => {
    const plain = framedIn(builtin("overlay-exif"), REAL);
    expect(changesIn(plain)).toEqual({ overrides: {}, hidden: [] });
    expect(layerIn(plain, "logo")).toMatchObject({ shadow: true, shadowColor: "#000000", shadowOpacity: 45, shadowX: 0, shadowY: 0 });
    const own = framedIn(builtin("overlay-exif"), REAL, { change: changing("logo", { shadow: true, shadowColor: "#ff0000" }) });
    // What is the template's of it (that there is one) is no change.
    expect(own.frame.overrides.logo).toMatchObject({ shadowColor: "#ff0000", shadowOpacity: 60 });
    expect(own.frame.overrides.logo).not.toHaveProperty("shadow");
    expect(layerIn(own, "logo")).toMatchObject({ shadow: true, shadowColor: "#ff0000", shadowOpacity: 60 });
  });

  it("the wash over the photo", () => {
    const made = framedIn(builtin("overlay-exif"), REAL, { change: changing("scrim", { coverage: 0.7, opacity: 40 }) });
    expect(made.frame.overrides).toEqual({ scrim: { opacity: 40, coverage: 0.7 } });
    expect(layerIn(made, "scrim")).toMatchObject({ type: "overlay", coverage: 0.7, opacity: 40 });
  });

  it("behind the photo's subject: the photo's own, where it can be", () => {
    const tpl = builtin("overlay-exif");
    const key = applied(tpl, REAL).layers.find((layer) => layer.type === "text").presetKey;
    const made = framedIn(tpl, REAL, { change: changing(key, { zPosition: 0.4 }) });
    expect(made.frame.hidden).toEqual([key]);
    expect(made.photo.children).toMatchObject([{ type: "text", occlusion: { mask: "depth", z: 0.4 } }]);
    expect(made.photo.masks).toMatchObject([{ id: "depth", kind: "depth" }]);
    // In the margin nothing is in front of it.
    const inMargin = inBar(changing("model", { zPosition: 0.4 }));
    expect(inMargin.photo.children).toEqual([]);
    expect(inMargin.photo.masks).toEqual([]);
    expect(inMargin.nodes).toMatchObject([{ type: "text", autoColor: true }]);
  });

  it("a slip of the preview's own pixels is no drag", () => {
    const px = 1 / SHRUNK.view.width;
    expect(overridesOf(changing("model", ({ x }) => ({ x: x + 1.5 * px })))).toEqual({});
    expect(Object.keys(overridesOf(changing("model", ({ x }) => ({ x: x + 3 * px }))))).toEqual(["model"]);
    // Nor is what no one could see, whatever the layers were laid out on.
    const exact = (by) => framedIn(builtin("bar-id"), EXACT, { change: changing("model", ({ x }) => ({ x: x + by })) }).frame.overrides;
    expect(exact(5e-5)).toEqual({});
    expect(Object.keys(exact(5e-4))).toEqual(["model"]);
  });
});

describe("what is not the template's", () => {
  const plate = (patch) => createDefaultLayer({ id: "plate", text: "Tokyo", fontSize: 60, ...patch });

  it("a pasted copy of an element is a layer of its own", () => {
    const made = framedIn(builtin("bar-id"), REAL, { change: (layers) => [...layers, { ...layers[0], id: "copy", x: 0.6, fillColor: "#ff0000" }] });
    expect(changesIn(made)).toEqual({ overrides: {}, hidden: [] });
    expect(made.nodes).toMatchObject([{ id: "copy", type: "text", text: "Canon EOS R5", bind: { content: "{camera_model}", from: "driver" }, fillColor: "#ff0000", autoColor: true, place: { of: "parent" } }]);
    expect(made.nodes[0]).not.toHaveProperty("presetKey");
  });

  it("a layer of another template, or of none, is one too", () => {
    const other = applied(builtin("bar-dark"), REAL).layers[0];
    const made = framedIn(builtin("bar-id"), REAL, { change: (layers) => [applied(builtin("overlay-exif"), REAL).layers[0], ...layers.slice(1), { ...other, id: "other" }] });
    expect(made.frame).toMatchObject({ component: "builtin:bar-id@1", overrides: {}, hidden: ["model"] });
    expect(made.photo.children).toMatchObject([{ type: "shape" }]);
    expect(made.nodes).toMatchObject([{ id: "other", fillColor: other.fillColor }]);

    // Not part of the frame, whatever it says it came from.
    const loose = framedIn(builtin("bar-id"), REAL, { change: (layers) => layers.map(({ fromPreset: _frame, ...layer }) => layer) });
    expect(loose.frame).toBeNull();
    expect(loose.nodes).toHaveLength(3);
    const one = framedIn(builtin("bar-id"), REAL, { change: changing("model", { fromPreset: false }) });
    expect(one.frame.hidden).toEqual(["model"]);
    expect(one.nodes).toMatchObject([{ type: "text", autoColor: false }]);
  });

  it("a text dragged into a margin is on the artboard, and comes back where it was", () => {
    const layer = plate({ x: 0.31, y: 1.06, rotation: 20, glow: true, glowBlur: 31 });
    const made = framedIn(builtin("bar-id"), REAL, { change: (layers) => [...layers, layer] });
    expect(made.photo.children).toEqual([]);
    expect(made.nodes).toMatchObject([{ id: "plate", autoColor: false, place: { h: { edge: "left" }, v: { edge: "bottom" }, of: "parent" } }]);
    const back = made.back().layers.find(({ id }) => id === "plate");
    expect(apart(back, layer, REAL)).toBeLessThan(1e-9);
    for (const [field, value] of Object.entries(layer)) {
      if (field !== "x" && field !== "y") expect(back[field], field).toEqual(typeof value === "number" ? expect.closeTo(value, 9) : value);
    }
  });

  it("a text on the photo is attached to it, and one off it without margins too while its anchor is on the photo", () => {
    const made = documentOf({ layers: [plate({ x: 0.2, y: 0.9 }), createStickerLayer({ stickerPath: "/cat.png", naturalWidth: 200, naturalHeight: 100 }, { id: "cat", x: 0.95, y: 0.05 })] }, preview({ w: 6000, h: 4000 }, { crop: { x: 3000, y: 0, w: 3000, h: 4000 } }));
    expect(made.photo.children).toMatchObject([{ id: "plate", anchor: { u: 0.2, v: 0.9 } }, { id: "cat", anchor: { u: 0.95, v: 0.05 } }]);
    expect(made.nodes).toEqual([]);
    expect(made.frame).toBeNull();
  });

  it("what the frame's panel added is on the artboard, over the photo too", () => {
    const info = plate({ id: "info", fromPreset: true, x: 0.2, y: 0.5, tokenSource: { content: "{camera_model}" }, text: "Canon EOS R5" });
    const logo = createStickerLayer({ stickerPath: "data:image/png;base64,AA", naturalWidth: 300, naturalHeight: 100, sourceLabel: "Me" }, { id: "logo", fromPreset: true, x: 0.8, y: 1.1, scale: 0.1, logoRef: { source: "personal", id: "me", color: null } });
    const made = documentOf({ canvas: { ...bareCanvas, pad: { ...bareCanvas.pad, bottom: 0.2 }, bg: { color: "#ffffff" } }, layers: [info, logo] }, REAL);
    expect(made.frame).toBeNull();
    expect(made.nodes).toMatchObject([
      { id: "info", type: "text", autoColor: true, bind: { content: "{camera_model}" } },
      { id: "logo", type: "image", source: { kind: "personal-logo", key: "me" }, pixels: { kind: "blob" }, name: "Me", natural: { w: 300, h: 100 } },
    ]);
    expect(made.nodes[1]).not.toHaveProperty("autoColor");
    const { layers } = made.back();
    for (const [i, layer] of [info, logo].entries()) {
      expect(apart(layers[i], layer, REAL)).toBeLessThan(1e-9);
      expect(layers[i]).toMatchObject({ id: layer.id, fromPreset: true, ...(layer.type === "sticker" ? { stickerPath: layer.stickerPath, logoRef: layer.logoRef, scale: expect.closeTo(0.1, 9) } : { tokenSource: layer.tokenSource }) });
    }
  });

  it("washes and an old scrim: under what is attached after them, in their order", () => {
    const wash = (id, more) => createOverlayLayer({ id, color: "#102030", mode: "solid", ...more });
    const layers = [wash("under"), plate({ x: 0.5, y: 0.5 }), wash("over", { edge: "top", coverage: 0.5 })];
    const made = documentOf({ canvas: { ...bareCanvas, scrim: { edge: "bottom", from: "rgba(0,0,0,0)", to: "rgba(0,0,0,0.6)", height: 0.3 } }, layers }, REAL);
    expect(made.photo.children.map((node) => [node.id, node.type])).toEqual([["scrim", "shape"], ["under", "shape"], ["plate", "text"], ["over", "shape"]]);
    expect(made.photo.children[0]).toMatchObject({ shape: "wash", edge: "bottom", coverage: 0.3 });
    const back = made.back();
    expect(back.state.canvas.scrim).toBeNull();
    expect(back.layers.map(({ id }) => id)).toEqual(["scrim", "under", "plate", "over"]);
  });

  it("is drawn over the template's words, or under them, as it was", () => {
    const tpl = builtin("bar-id");
    const margin = (id) => plate({ id, x: 0.5, y: 1.06 });
    const made = framedIn(tpl, REAL, { change: ([model, ...rest]) => [margin("before"), model, margin("between"), ...rest] });
    expect(made.board.children.map(({ id }) => id)).toEqual(["photo", "before", "frame", "between"]);
    // What a template has on the photo has no say in that, and neither has one with
    // nothing else.
    const saved = framedIn(savedTemplate(), preview({ w: 6000, h: 4000 }), { change: ([wash, ...rest]) => [wash, plate({ id: "before", x: 0.5, y: 1.2 }), ...rest] });
    expect(saved.board.children.map(({ id }) => id)).toEqual(["photo", "before", "frame"]);
    const washOnly = framedIn(savedTemplate(), preview({ w: 6000, h: 4000 }), { change: ([wash]) => [plate({ id: "before", x: 0.5, y: 1.2 }), wash] });
    expect(washOnly.board.children.map(({ id }) => id)).toEqual(["photo", "frame", "before"]);
    const onIt = framedIn(builtin("overlay-min"), REAL, { change: (layers) => [plate({ id: "before", fromPreset: true, x: 0.5, y: 0.2 }), ...layers] });
    expect(onIt.board.children.map(({ id }) => id)).toEqual(["photo", "frame", "before"]);
    const { state, layers: back } = onIt.back();
    expect(documentOf({ canvas: state.canvas, layers: back }, REAL).board.children.map(({ id }) => id)).toEqual(["photo", "frame", "before"]);
    // A camera is under all of it.
    const around = framedIn(tpl, REAL, { change: (layers) => [margin("before"), ...layers], canvas: { mockup: SCREEN } });
    expect(around.board.children.map(({ id }) => id)).toEqual(["photo", "frame", "before"]);
    expect(around.board.size.target).toBe("frame");
    // So is what a template has on the photo.
    const overlay = framedIn(builtin("overlay-exif"), REAL, { change: (layers) => [plate({ x: 0.5, y: 0.2 }), ...layers] });
    expect(overlay.back().layers.map(({ id, presetKey }) => presetKey ?? id).at(-1)).toBe("plate");
  });

  it("a camera with no words is the plain template", () => {
    for (const [layout, id] of [["screen", "camera-screen-plain"], ["stack", "camera-screen-stack-plain"]]) {
      const mockup = { ...SCREEN, layout };
      const made = documentOf({ canvas: { ...bareCanvas, mockup, bg: { color: "#ffffff" } } }, REAL);
      expect(made.frame).toMatchObject({ component: `builtin:${id}@1`, params: { mockup }, overrides: {}, hidden: [], slots: { photo: "photo" } });
      expect(made.board.size.target).toBe("frame");
      expect(hasPad(made.layout.pad)).toBe(true);
      expect(made.back()).toMatchObject({ layers: [], state: { canvas: { mockup } } });
    }
  });

  it("is all of it, when there is no such template any more", () => {
    const tpl = savedTemplate();
    const today = applied(tpl, EXACT);
    const made = documentOf(today, EXACT, { userTemplates: [] });
    expect(made.frame).toBeNull();
    expect(made.doc.components).toEqual({});
    expect(made.photo.children).toMatchObject([{ type: "shape", shape: "wash" }]);
    expect(made.nodes).toHaveLength(today.layers.length - 1);
    const { layers } = made.back();
    for (const [i, layer] of today.layers.entries()) if (layer.type !== "overlay") expect(apart(layers[i], layer, EXACT) / EXACT.view.width).toBeLessThan(1e-9);
  });

  it("has an id of its own", () => {
    const layers = ["photo", "frame", "scrim", "a", "a", undefined].map((id) => ({ ...plate({ x: 0.5, y: 0.5 }), id }));
    const made = documentOf({ canvas: { ...bareCanvas, scrim: { edge: "bottom" } }, layers }, REAL);
    const ids = made.photo.children.map(({ id }) => id);
    expect(ids).toHaveLength(7);
    expect(new Set([...ids, "photo", "frame"]).size).toBe(9);
    expect(validateDoc(made.doc)).toEqual([]);
  });

  it("has one that a document can have", () => {
    const ids = ["constructor", "__proto__", "", 3, "frame/model", "frame/anything", "frames/mine"];
    const layers = ids.map((id) => ({ ...plate({ x: 0.5, y: 0.5 }), id }));
    const made = documentOf({ layers }, REAL);
    expect(made.photo.children.map(({ id }) => id)).toEqual(["legacy-0", "legacy-1", "legacy-2", "legacy-3", "legacy-4", "legacy-5", "frames/mine"]);
    expect(validateDoc(made.doc)).toEqual([]);
    expect(made.back().layers.map(({ text }) => text)).toEqual(ids.map(() => "Tokyo"));
  });

  it("not that of the element it once was, which may be shown again", () => {
    const tpl = builtin("overlay-min");
    const first = framedIn(tpl, EXACT);
    const { state, layers } = first.back();
    expect(layers.map(({ id }) => id)).toEqual(["frame/scrim", "frame/exif"]);
    const behind = documentOf({ canvas: state.canvas, layers: changing("exif", { zPosition: 0.4 })(layers) }, EXACT);
    expect(behind.frame.hidden).toEqual(["exif"]);
    behind.frame.hidden = [];
    expect(validateDoc(behind.doc)).toEqual([]);
    const layout = resolveArtboard(behind.doc, envOf(CANON));
    const own = behind.photo.children.at(-1);
    expect(Object.keys(layout.boxes).sort()).toEqual(["frame", "frame/exif", "frame/scrim", own.id, "photo"].sort());
    const shown = legacyFromDoc(behind.doc, { s1: EXACT.s1, layout }).layers.map(({ id }) => id);
    expect(new Set(shown).size).toBe(shown.length);
  });
});

describe("a user's template", () => {
  const landscape = preview({ w: 6000, h: 4000 });
  const portrait = preview({ w: 3000, h: 4500 });

  it("only put on, on two shapes of photo", () => {
    for (const where of [landscape, portrait]) {
      for (const tpl of [savedTemplate(), savedTemplate({ aspect: "9:16" }), savedTemplate({ mockup: SCREEN })]) {
        for (const exif of [CANON, EXIF["Ricoh GR"]]) {
          const made = framedIn(tpl, where, { exif });
          expect(changesIn(made)).toEqual({ overrides: {}, hidden: [] });
          expect(made.frame.component).toBe("user:1@1");
          expect(made.nodes).toEqual([]);
        }
      }
    }
  });

  it("changed, as a built-in one", () => {
    const made = framedIn(savedTemplate(), portrait, {
      change: (layers) => changing("l1", { fillColor: "#333333" })(changing("l2", { text: "now" })(layers)).filter((layer) => layer.presetKey !== "l5"),
    });
    expect(changesIn(made)).toEqual({ overrides: { l2: { text: "now" } }, hidden: ["l5"] });
    // Another picture in a picture's place is none of the template's.
    const swapped = framedIn(savedTemplate(), portrait, { change: changing("l6", { stickerPath: "/dog.png" }) });
    expect(swapped.frame.hidden).toEqual(["l6"]);
    expect(swapped.nodes).toMatchObject([{ type: "image", source: { kind: "file", path: "/dog.png" } }]);
  });
});

describe("the rest of the edit", () => {
  const states = [
    { name: "as it is" },
    { name: "cropped", crop: { x: 700, y: 300, w: 2500, h: 3000 } },
    { name: "turned", state: { quarterTurns: 1 }, size: { width: 4000, height: 6000 } },
    { name: "mirrored and straightened", state: { flipX: true, freeAngle: -4 }, crop: { x: 900, y: 700, w: 4000, h: 2500 } },
  ];

  it.each(states)("$name: the same back, with a layer of every kind", ({ state = {}, crop, size }) => {
    const where = preview({ w: 6000, h: 4000 }, { ...size, crop });
    const [x0, y0, w0, h0] = crop ? [where.view.crop.x, where.view.crop.y, where.view.crop.width, where.view.crop.height] : [0, 0, 1, 1];
    const at = (u, v) => ({ x: x0 + u * w0, y: y0 + v * h0 });
    const today = applied(builtin("bar-id"), where);
    const own = [
      createOverlayLayer({ id: "wash", color: "#102030", mode: "solid" }),
      createDefaultLayer({ id: "on", text: "on it", ...at(0.3, 0.4), rotation: 10 }),
      createStickerLayer({ stickerPath: "/cat.png", naturalWidth: 200, naturalHeight: 100 }, { id: "cat", ...at(0.9, 0.2), scale: 0.1, zPosition: 0.5 }),
      createDefaultLayer({ id: "below", text: "below", ...at(0.4, 1.06), fontSize: 30 }),
      createStickerLayer({ stickerPath: "data:image/png;base64,AA", naturalWidth: 80, naturalHeight: 160 }, { id: "stamp", ...at(0.6, 1.05), scale: 0.02, rotation: 8 }),
    ];
    const editorState = { ...state, lut: { id: "l", name: "L", strength: 0.4 } };
    const made = documentOf({ canvas: today.canvas, layers: [...own.slice(0, 3), ...today.layers, ...own.slice(3)], state: editorState, depth: { feather: 0.2 } }, where);

    expect(validateDoc(made.doc)).toEqual([]);
    const saved = copy(made.doc);
    expect(normalizeDoc(saved)).toEqual({ doc: saved, readOnly: null });
    expect(changesIn(made)).toEqual({ overrides: {}, hidden: [] });

    const back = made.back();
    expect(back.depth).toEqual({ feather: 0.2 });
    expect(back.state.lut).toEqual(editorState.lut);
    if (crop) for (const [field, value] of Object.entries(where.view.crop)) expect(back.normalizedCrop[field]).toBeCloseTo(value, 12);
    else expect(back.normalizedCrop).toBeNull();
    expect(back.layers.map(({ id, presetKey }) => presetKey ?? id)).toEqual(["wash", "on", "cat", "model", "lens", "logo", "below", "stamp"]);
    for (const layer of [...own, ...today.layers]) {
      const again = back.layers.find(({ id, presetKey }) => (layer.presetKey ? presetKey === layer.presetKey : id === layer.id));
      if (layer.type === "overlay") continue;
      expect(apart(again, layer, where), layer.presetKey ?? layer.id).toBeLessThan(layer.presetKey ? 2 : 1e-6);
      const k = layer.presetKey ? 0.01 : 1e-9;
      if (layer.type === "sticker") expect(Math.abs(again.scale / layer.scale - 1)).toBeLessThan(k);
      else expect(Math.abs(again.fontSize / layer.fontSize - 1)).toBeLessThan(k);
      expect(again.zPosition).toBe(layer.zPosition);
    }
  });

  it("the example document, as today's edit and back", () => {
    const { doc: example } = normalizeDoc(copy(fixture.framed));
    const env = envOf(EXIF["Sony α7C II"], { pictureSize: () => ({ w: 300, h: 200 }) });
    const s1 = { w: 6000, h: 6000 / example.sources.s1.s1Aspect };
    const blobs = blobStore();
    const { state, layers, normalizedCrop } = legacyFromDoc(example, { s1, blobs, layout: resolveArtboard(example, env) });
    expect(layers.map(({ id, presetKey }) => presetKey ?? id)).toEqual(["t1", "k1", "model", "logo", "sig"]);
    expect("split" in state).toBe(false);
    const again = docFromLegacy({ editorState: state, layers, depth: { feather: 0.08 } }, { normalizedCrop, s1, blobs, env });

    const [was, now] = [example, again].map(({ artboards: [board], components }) => {
      const [photo, frame, sig] = board.children;
      const [{ id: t1, name: _t, ...text }, { anchor, scale }] = photo.children;
      return { components, size: board.size, fill: board.fill, geometry: photo.geometry, frame, sig, t1, text, sticker: { anchor, scale } };
    });
    expect(differences(now, was)).toEqual([]);
  });

  it("where nothing is cut off, the layers are drawn where they are drawn today", () => {
    const where = preview({ w: 6000, h: 4000 }, { crop: { x: 600, y: 400, w: 4800, h: 2800 } });
    const layer = createDefaultLayer({ id: "below", text: "below", x: 0.5, y: 0.97, fontSize: 30 });
    const made = documentOf({ canvas: { ...bareCanvas, pad: { top: 0.1, right: 0.05, bottom: 0.3, left: 0.2 } }, layers: [layer] }, where);
    // saveImage: a layer is at (x · W − the crop's left + the left margin) of the output.
    const [x, y] = affine.apply(made.layout.boxes.below.matrix, [0.5, 0.5]);
    expect(x * 2800).toBeCloseTo(0.5 * 6000 - 600 + 0.2 * 2800, 6);
    expect(y * 2800).toBeCloseTo(0.97 * 4000 - 400 + 0.1 * 2800, 6);
  });

  it("a background: the canvas's; white where margins have none; kept without margins", () => {
    const fillOf = (canvas) => documentOf({ canvas: { ...bareCanvas, ...canvas } }, REAL).board.fill;
    expect(fillOf({})).toBeNull();
    expect(fillOf({ pad: { ...bareCanvas.pad, top: 0.1 } })).toEqual({ kind: "solid", color: "#ffffff" });
    expect(fillOf({ aspect: "1:1" })).toEqual({ kind: "solid", color: "#ffffff" });
    expect(fillOf({ mockup: { ...SCREEN, id: MOCKUPS[0].id } })).toEqual({ kind: "solid", color: "#ffffff" });
    expect(fillOf({ bg: { mode: "blur", color: "#ff0000" } })).toEqual({ kind: "derived", from: "photo", mode: "blur", color: "#ff0000" });
  });

  it("the photo's corners and shadow, the margins and the ratio", () => {
    const canvas = { ...bareCanvas, pad: { top: 0.1, right: 0.1, bottom: 0.3, left: 0.1 }, aspect: "4:5", photo: { radius: 20, shadow: 40 }, bg: { mode: "solid", color: "#eeeeee" } };
    const made = documentOf({ canvas }, REAL);
    expect(made.photo.style).toEqual(canvas.photo);
    expect(made.board.size).toEqual({ mode: "hug", target: "photo", pad: canvas.pad, aspect: "4:5" });
    expect(made.back().state.canvas).toEqual(canvas);
    made.board.size.aspect = { w: 4, h: 5 };
    expect(made.back().state.canvas.aspect).toBe("4:5");
  });

  it("needs a layout to say where things on the artboard are, and cannot say what today's editor has not", () => {
    const made = framedIn(builtin("bar-id"), REAL);
    expect(() => made.back({ layout: null })).toThrow(RangeError);
    const { children } = made.board;
    const add = (node) => { made.board.children = [...children, { id: "x", visible: true, ...node }]; };
    for (const node of [{ type: "shape", shape: "wash" }, { type: "image", source: { kind: "source", sid: "s1" }, place: {} }]) {
      for (const own of [node, { type: "group", children: [{ id: "y", visible: true, ...node }] }]) {
        add(own);
        expect(() => made.back(), own.type).toThrow(RangeError);
      }
    }
    // Words of the photo's are what they are now.
    add({ ...made.layout.resolved.frame[0], id: "x", element: undefined, text: "before" });
    made.layout.texts.x = "after";
    made.layout.boxes.x = made.layout.boxes["frame/model"];
    expect(made.back().layers.at(-1)).toMatchObject({ id: "x", text: "after" });
    // What is not shown is not a layer.
    made.photo.children = [{ id: "y", visible: false, type: "shape" }, { id: "z", visible: true, type: "shape" }];
    made.frame.visible = false;
    add({ visible: false, type: "group", children: [{ id: "w", visible: true, type: "shape" }] });
    expect(made.back().layers.map(({ id }) => id)).toEqual(["z"]);
  });

  // v1 has no groups. What is seen of what is in one, by itself: of two groups, a quarter; of
  // a text's background too, which is drawn by its own opacity, where it has one.
  it("what is in a group is a layer by itself, seen through as it is in it", () => {
    const layers = [
      createDefaultLayer({ id: "a", text: "a", x: 0.3, y: 0.5, opacity: 80, bgMode: "solid", bgOpacity: 60 }),
      createDefaultLayer({ id: "b", text: "b", x: 0.6, y: 0.5, opacity: 1, bgMode: "none", bgOpacity: 60 }),
      createDefaultLayer({ id: "c", text: "c", x: 0.5, y: 1.1, fromPreset: true, bgMode: "gradient", bgOpacity: 1 }),
      createStickerLayer({ stickerPath: "/cat.png", naturalWidth: 9, naturalHeight: 6 }, { id: "d", x: 0.2, y: 1.1, scale: 0.1, fromPreset: true }),
    ];
    const made = documentOf({ canvas: { ...bareCanvas, pad: { top: 0, right: 0, bottom: 0.3, left: 0 } }, layers }, REAL);
    const flat = made.back().layers;
    const grouped = (outer, inner = {}) => {
      const group = (id, children, more) => createGroup({ id, children, ...more });
      const [photo, c, d] = made.board.children;
      const [a, b] = made.photo.children;
      return legacyFromDoc({ ...made.doc, artboards: [{
        ...made.board, children: [{ ...photo, children: [group("g", [a, group("h", [b], inner)], outer)] }, group("k", [group("l", [c], inner), d], outer)],
      }] }, { s1: REAL.s1, blobs: made.blobs, layout: made.layout }).layers;
    };
    expect(grouped()).toEqual(flat);
    const [a, b, c, d] = flat;
    expect(grouped({ opacity: 50 }, { opacity: 50 })).toEqual([
      { ...a, opacity: 40, bgOpacity: 30 }, { ...b, opacity: 1 }, { ...c, opacity: 25, bgOpacity: 1 }, { ...d, opacity: 50 },
    ]);
    expect(grouped({ opacity: 0 }).map(({ opacity }) => opacity)).toEqual([0, 0, 0, 0]);
    expect(grouped({}, { visible: false })).toEqual([a, d]);
    expect(grouped({ visible: false })).toEqual([]);
  });

  it("a LUT of none reads as none", () => {
    const made = documentOf({}, REAL);
    made.photo.adjustments = [{ id: "lut", kind: "lut", v: 1, enabled: true, mask: null, strength: 1, lut: null }];
    expect(made.back().state).toMatchObject({ lut: null });
  });
});
