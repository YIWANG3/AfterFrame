import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DEFAULT_GEOMETRY, createGroup, createImageLayer, createShapeLayer, createTextLayer, validateDoc } from "../../../../shared/editDocument.mjs";
import { affine } from "../../../../shared/editGeometry.mjs";
import { FRAME_TEMPLATES } from "../frameTemplates";
import { outputGeometry, templateFromLayers } from "../frameUserTemplates";
import { lookOfPicture } from "../render/editedPicture";
import { createDefaultLayer, createOverlayLayer, createStickerLayer } from "../textState";
import { addAttached, patchBoard, photoOf, setNodeFields } from "./commands";
import { componentFromBuiltin, componentFromUserTemplate } from "./components";
import { withColors } from "./frameColors";
import { addPlaced, applyTemplate, fillOfBg, setHidden } from "./frameCommands";
import { resolveArtboard } from "./layout";
import { gathered } from "./nodeTree";
import { blankDoc, photoDoc } from "./photoDoc";
import { placedOf } from "./testing/edit";
import {
  LIBRARY, EXIF, SHAPES, differences, envOf, measure, s1Of, savedTemplate, stubbedDocument, todaysBuiltin, todaysUser, withLogoShadow,
} from "./testing/todaysFrame";
import { BASE_STATE, docFromLegacy } from "./testing/v1Edit";
import { userTemplateFromArtboard } from "./userTemplate";

beforeAll(() => { vi.stubGlobal("document", stubbedDocument()); });
afterAll(() => vi.unstubAllGlobals());

const CANON = EXIF["Canon R5"];
const blobs = { put: () => "sha1", get: () => "data:" };
const given = { id: "user:2", name: "Saved", measure, exif: CANON, stickers: [...LIBRARY, { id: "cat", path: "/cat.png" }] };

// A frame as the editor has it, saved by way of its document.
function saveOf({ canvas, layers }, s1, { userTemplates = [], normalizedCrop = null, geometry = {}, exif = CANON } = {}) {
  const env = envOf(exif);
  const doc = docFromLegacy({ editorState: { ...geometry, canvas: { ...BASE_STATE.canvas, ...canvas } }, layers }, { normalizedCrop, s1, blobs, env, userTemplates });
  return userTemplateFromArtboard(doc, resolveArtboard(doc, env), { ...given, exif });
}

// And as it saves it today (useFrameTool.saveTemplate).
function saveToday({ canvas: { pad, bg, aspect, photo, mockup }, layers, layoutPad }, s1, crop = null) {
  return templateFromLayers({
    ...given, layers: layers.filter((layer) => layer.fromPreset), pad, bg, aspect, photo, mockup,
    geom: outputGeometry({ fullW: s1.w, fullH: s1.h, crop, pad: layoutPad }),
  });
}

// Whichever way it is written: a solid background without its mode, a template's
// wash by the name the layer list has for every wash.
const written = ({ canvas, layers, ...template }) => ({
  ...template,
  canvas: { ...canvas, bg: { mode: "solid", ...canvas.bg } },
  layers: layers.map((layer) => (layer.type === "overlay" ? { ...layer, sourceLabel: layer.sourceLabel ?? "Overlay" } : layer)),
});
const same = (ours, theirs) => expect(differences(written(ours.template), written(theirs.template))).toEqual([]);

describe("a template saved of a document", () => {
  it.each(FRAME_TEMPLATES.map((tpl) => [tpl.id, tpl]))("is the one the editor saves today: %s", (_id, tpl) => {
    for (const ratio of Object.values(SHAPES)) {
      const s1 = s1Of(ratio);
      const { canvas, layers } = todaysBuiltin(tpl, { view: { width: s1.w, height: s1.h, crop: null }, base: { width: s1.w, height: s1.h }, exif: CANON });
      const mockup = canvas.mockup && { ...canvas.mockup };
      const ours = saveOf({ canvas, layers }, s1);
      // The photo's own camera is saved as whichever is the photo's; a logo on the photo
      // with the shadow the document gives it (withLogoShadow), the artboard's width in
      // the photo's.
      const wide = 1 + ((canvas.layoutPad.left + canvas.layoutPad.right) * Math.min(s1.w, s1.h)) / s1.w;
      const shadowed = layers.map((layer) => withLogoShadow(layer, tpl, wide));
      const theirs = saveToday({ canvas: { ...canvas, mockup: mockup && { ...mockup, id: "auto" } }, layers: shadowed, layoutPad: canvas.layoutPad }, s1);
      same(ours, theirs);
      expect(ours.skipped).toBe(0);
      expect(ours.template).toMatchObject({ id: "user:2", name: "Saved", kind: "layers" });
      expect(JSON.stringify(ours.template)).not.toMatch(/presetKey|presetId|fromPreset|data:/);
    }
  });

  it("with what the user changed, of a photo that is turned and cropped", () => {
    const s1 = s1Of([3, 2]);
    const crop = { x: 0.1, y: 0.2, width: 0.8, height: 0.5 };
    const view = { width: s1.h, height: s1.w, crop };
    const tpl = FRAME_TEMPLATES.find((item) => item.id === "bar-full");
    const { canvas, layers } = todaysBuiltin(tpl, { view, base: { width: crop.width * view.width, height: crop.height * view.height }, exif: CANON });
    const changed = layers.filter((layer) => layer.presetKey !== "lens").map((layer) => (layer.presetKey === "exif" ? { ...layer, x: 0.4, y: 0.8, fillColor: "#ff0000" } : layer));
    const frame = [
      ...changed,
      createDefaultLayer({ text: "Tokyo", x: 0.5, y: 0.75, fontSize: 40, fromPreset: true }),
      createStickerLayer({ stickerPath: "/cat.png", naturalWidth: 200, naturalHeight: 100, sourceLabel: "Cat" }, { x: 0.8, y: 0.75, scale: 0.1, fromPreset: true }),
      createStickerLayer({ stickerPath: "data:image/png;base64,AA", naturalWidth: 200, naturalHeight: 100 }, { x: 0.2, y: 0.75, scale: 0.1, fromPreset: true }),
    ];
    const ours = saveOf({ canvas, layers: frame }, s1, { normalizedCrop: crop, geometry: { quarterTurns: 1 } });
    same(ours, saveToday({ canvas, layers: frame, layoutPad: canvas.layoutPad }, { w: view.width, h: view.height }, crop));
    expect(ours.skipped).toBe(1); // a picture that is only pixels
  });

  it("of a user's template, and that again", () => {
    const tpl = savedTemplate({ aspect: "4:5", photo: { radius: 10, shadow: 20 } });
    for (const s1 of [s1Of([3, 2]), s1Of([2, 3])]) {
      const { layers, layoutPad } = todaysUser(tpl, { view: { width: s1.w, height: s1.h, crop: null }, exif: CANON });
      const ours = saveOf({ canvas: tpl.canvas, layers }, s1, { userTemplates: [tpl] });
      same(ours, saveToday({ canvas: tpl.canvas, layers, layoutPad }, s1));
      const again = todaysUser(ours.template, { view: { width: s1.w, height: s1.h, crop: null }, exif: CANON });
      expect(differences(again.layers.map(({ x, y, scale }) => ({ x, y, scale })), layers.map(({ x, y, scale }) => ({ x, y, scale })))).toEqual([]);
      expect(() => componentFromUserTemplate(ours.template)).not.toThrow();
    }
  });

  it("what is on the artboard, and not what is on the photo", () => {
    const doc = photoDoc({
      s1: { w: 3, h: 2 },
      photo: { children: [createTextLayer({ id: "on", text: "on it", fontFamily: "Inter", fontSize: 40, anchor: { u: 0.5, v: 0.5 } })] },
      artboard: {
        fill: { kind: "derived", from: "photo", mode: "blur" },
        children: [
          createTextLayer({ id: "below", text: "Tokyo", fontFamily: "Inter", fontSize: 48, place: { h: { edge: "left", d: 0.1 }, v: { edge: "bottom", d: 0.05 }, of: "parent" } }),
          createImageLayer({ id: "cat", source: { kind: "file", path: "/cat.png" }, natural: { w: 2, h: 1 }, height: 0.1, place: { h: { edge: "right", d: 0.1 }, v: { edge: "bottom", d: 0.05 }, of: "parent" } }),
        ],
      },
      size: { pad: { bottom: 0.3 }, aspect: { w: 4, h: 5 } },
    });
    const sizes = [];
    const measuring = (text, font) => { sizes.push(font.fontPx); return measure(text, font); };
    const { template } = userTemplateFromArtboard(doc, resolveArtboard(doc, envOf(CANON)), { ...given, measure: measuring });
    expect(sizes).toEqual([expect.closeTo(48, 9)]); // as the layout measures it
    expect(template.canvas).toMatchObject({ pad: { top: 0, right: 0, bottom: 0.3, left: 0 }, bg: { mode: "blur" }, aspect: "4:5", photo: null });
    expect(template.layers).toMatchObject([
      { type: "text", text: "Tokyo", sizeS: { fontSize: expect.closeTo(48 / 1920, 9) }, pin: { h: { edge: "left", d: expect.closeTo(0.1, 9) }, v: { edge: "bottom", d: expect.closeTo(0.05, 9) } } },
      { type: "sticker", stickerPath: "/cat.png", heightS: expect.closeTo(0.1, 9), pin: { h: { edge: "right" }, v: { edge: "bottom" } } },
    ]);
  });

  // On the artboard `a` and `b`, on the photo `c`, `d` and a wash.
  const place = { h: { edge: "left", d: 0.1 }, v: { edge: "bottom", d: 0.05 }, of: "parent" };
  const edited = () => photoDoc({
    s1: { w: 3, h: 2 },
    photo: { children: [
      createShapeLayer({ id: "wash" }),
      ...["c", "d"].map((id) => createTextLayer({ id, text: id, fontFamily: "Inter", fontSize: 40, anchor: { u: 0.5, v: 0.5 } })),
    ] },
    artboard: { children: ["a", "b"].map((id) => createTextLayer({ id, text: id, fontFamily: "Inter", fontSize: 48, opacity: 80, bgMode: "solid", bgOpacity: 60, place })) },
    size: { pad: { bottom: 0.3 } },
  });
  const save = (doc) => userTemplateFromArtboard(doc, resolveArtboard(doc, envOf(CANON)), given);
  const group = (ids, more) => (doc) => gathered(doc, ids, createGroup(more));

  it("has no groups: what is in one is in it by itself, as it is seen, and nothing of a hidden one", () => {
    const doc = edited();
    const saved = save(doc);
    expect(save(group(["a", "b"], { id: "g" })(doc))).toEqual(saved);
    expect(save(group(["a", "h"], { id: "g", opacity: 50 })(group(["b"], { id: "h", opacity: 1 })(doc))).template).toEqual({
      ...saved.template, layers: [[40, 30], [1, 1]].map(([opacity, bgOpacity], i) => ({ ...saved.template.layers[i], opacity, bgOpacity })),
    });
    expect(save(group(["a", "h"], { id: "g" })(group(["b"], { id: "h", visible: false })(doc))).template.layers).toEqual(saved.template.layers.slice(0, 1));
  });

  it("says how many layers that are seen it has nothing of because they are on the photo, in a group or not: no wash, which could be nowhere else", () => {
    const doc = edited();
    expect(save(doc)).toMatchObject({ leftOnPhoto: 2, skipped: 0 });
    const inGroup = group(["c", "d"], { id: "g" })(doc);
    expect([save(inGroup).leftOnPhoto, save(inGroup).template.layers]).toEqual([2, save(doc).template.layers]);
    expect(save(setNodeFields(doc, "c", { visible: false })).leftOnPhoto).toBe(1);
    expect(save(setNodeFields(inGroup, "g", { visible: false })).leftOnPhoto).toBe(0);
    expect(save(photoDoc({ s1: { w: 3, h: 2 } })).leftOnPhoto).toBe(0);
  });

  it("a text goes by its width at the size the layout measures it at, whatever the photo's shape", () => {
    const widthOf = (_text, { fontPx }) => fontPx * 3 + (fontPx > 30 ? 50 : 0); // not in step with the size
    for (const s1 of [{ w: 3, h: 2 }, { w: 2, h: 3 }]) {
      const doc = photoDoc({
        s1,
        artboard: { children: [createTextLayer({ id: "below", text: "Tokyo", fontFamily: "Inter", fontSize: 48, place: { h: { edge: "left", d: 0.1 }, v: { edge: "bottom", d: 0.05 }, of: "parent" } })] },
        size: { pad: { bottom: 0.3 } },
      });
      const sizes = [];
      const measuring = (text, font) => { sizes.push(font.fontPx); return widthOf(text, font); };
      const { template } = userTemplateFromArtboard(doc, resolveArtboard(doc, envOf(CANON, { measure: widthOf })), { ...given, measure: measuring });
      expect(sizes).toEqual([expect.closeTo(48, 9)]);
      expect(template.layers[0].pin.h).toEqual({ edge: "left", d: expect.closeTo(0.1, 9) });
    }
  });

  it("a camera's logo is in it as this photo has it, and one the camera has none of is not", () => {
    const source = { kind: "brand-logo", logoRef: { variant: "wordmark", kind: null, strict: false }, bind: "driver" };
    const doc = photoDoc({
      s1: { w: 3, h: 2 },
      artboard: { children: [createImageLayer({ id: "logo", source, natural: { w: 480, h: 400 }, height: 0.08, place: { h: { edge: "left", d: 0.1 }, v: { edge: "bottom", d: 0.05 }, of: "parent" } })] },
      size: { pad: { bottom: 0.3 } },
    });
    const savedOn = (exif) => {
      const layout = resolveArtboard(doc, envOf(exif));
      return { layout, saved: userTemplateFromArtboard(doc, layout, { ...given, exif }) };
    };
    const { layout, saved } = savedOn(CANON);
    expect(layout.logos.logo.height).not.toBeCloseTo(0.08, 3);
    const bottom = layout.size.h - layout.boxes.logo.quad[2][1];
    expect(saved.template.layers).toEqual([expect.objectContaining({
      type: "sticker", logoRef: expect.objectContaining(source.logoRef), heightS: expect.closeTo(layout.logos.logo.height, 9),
      pin: { h: { edge: "left", d: expect.closeTo(0.1, 9) }, v: { edge: "bottom", d: expect.closeTo(bottom, 9) } },
    })]);
    expect(savedOn({ make: "Acme Optics" }).saved).toMatchObject({ skipped: 0, template: { layers: [] } });
  });

  it("a camera chosen by hand stays that camera", () => {
    const tpl = FRAME_TEMPLATES.find((item) => item.id === "camera-screen");
    // The photo's own, and the general ones for a photo whose camera has none.
    const chosen = [CANON, EXIF.iPhone].flatMap((exif) => [[3, 2], [2, 3], [5, 6]].map((ratio) => {
      const s1 = s1Of(ratio);
      const { canvas, layers } = todaysBuiltin(tpl, { view: { width: s1.w, height: s1.h, crop: null }, base: { width: s1.w, height: s1.h }, exif });
      expect(saveOf({ canvas, layers }, s1, { exif }).template.canvas.mockup).toMatchObject({ id: "auto", layout: canvas.mockup.layout });
      return canvas;
    }));
    const [canon, , , landscape, portrait, almostSquare] = chosen;
    expect(almostSquare.mockup.id).toBe(portrait.mockup.id);
    expect(new Set([canon, landscape, portrait].map(({ mockup }) => mockup.id)).size).toBe(3);
    expect(saveOf({ canvas: landscape, layers: [] }, s1Of([3, 2])).template.canvas.mockup.id).toBe(landscape.mockup.id);
  });

  it("a wash over the photo is the frame's only when the frame made it", () => {
    const s1 = s1Of([3, 2]);
    const own = createOverlayLayer({ id: "own", mode: "solid", color: "#112233" });
    const tpl = FRAME_TEMPLATES.find((item) => item.id === "overlay-exif");
    const { canvas, layers } = todaysBuiltin(tpl, { view: { width: s1.w, height: s1.h, crop: null }, base: { width: s1.w, height: s1.h }, exif: CANON });
    expect(saveOf({ canvas, layers: [own, ...layers] }, s1).template.layers.filter((layer) => layer.type === "overlay")).toHaveLength(1);
  });
});

// ── As it is seen ────────────────────────────────────────────────────────────

// A ground, and how light the photo is where it is looked at: a light photo on black and
// a dark one on white, so that what is over the photo and what is beside it are not
// coloured alike; a background made of the photo is as light as the photo.
const GROUNDS = [
  ["black", { mode: "solid", color: "#000000" }, 0.9],
  ["white", { mode: "solid", color: "#ffffff" }, 0.1],
  ["the photo blurred, dark", { mode: "blur", blur: 40 }, 0.1],
  ["the photo's colours, light", { mode: "palette" }, 0.9],
];
const PHOTOS = [["3:2", { w: 6000, h: 4000 }, CANON], ["2:3", { w: 4000, h: 6000 }, EXIF.iPhone]];

// A photo's edit with a template put on it, then on a ground, and what else is done to it:
// its document, and its layout with the colours the app gives, as the editor has them.
function onGround(component, { s1, exif, bg, light, change = (doc) => doc }) {
  const env = envOf(exif, { sampleBase: () => light, marginLight: () => light });
  const doc = change(patchBoard(applyTemplate(blankDoc({ s1 }), component, { exif }), { fill: fillOfBg(bg) }));
  return { doc, layout: withColors(doc, resolveArtboard(doc, env), env) };
}

// What is on the artboard, in the order a template keeps it (templateLayers.js): a template's
// elements over the photo, those beside it, the user's own. A wash has no colour of the
// app's: it is left out. Each as it is drawn.
function drawn({ doc, layout }) {
  const parts = layout.resolved.frame ?? [];
  const own = placedOf(doc).filter(({ id }) => layout.logos[id] !== null).map((node) => ({ ...node, ...layout.colors[node.id] }));
  return [...parts.filter(({ place }) => !place), ...parts.filter(({ place }) => place), ...own]
    .filter(({ type }) => type !== "shape")
    .map((node) => ({ ...node, src: node.src ?? layout.logos[node.id]?.src }));
}

// What a thing is drawn in: a text's colour and its shadow's, a picture's tint and the
// picture that is in it.
const inkOf = (node) => (node.type === "text"
  ? { fillColor: node.fillColor, shadowColor: node.shadow ? node.shadowColor : null }
  : { tint: node.tint?.color ?? null, src: node.src ?? null });
// And what a template keeps of it.
const keptInk = (layers) => layers.filter(({ type }) => type !== "overlay").map((layer) => (layer.type === "text"
  ? { fillColor: layer.fillColor, shadowColor: layer.shadow ? layer.shadowColor : null }
  : { tint: layer.logoRef?.color ?? null }));
const withoutPicture = ({ src: _src, ...ink }) => ink;

// Where a thing is drawn: its box on the artboard, not turned.
const boxOn = ({ layout }, { id }) => affine.bbox(layout.boxes[id].quad);

describe("a template saved of what is seen", () => {
  it.each(FRAME_TEMPLATES.map((tpl) => [tpl.id]))("keeps the colours it is drawn in, on black, on white and on the photo's own, and puts them on again: %s", (id) => {
    for (const [shape, s1, exif] of PHOTOS) {
      for (const [ground, bg, light] of GROUNDS) {
        const where = `${shape}, ${ground}`;
        const at = { s1, exif, bg, light };
        const was = onGround(componentFromBuiltin({ id }), at);
        const seen = drawn(was);
        const { template, skipped } = userTemplateFromArtboard(was.doc, was.layout, { ...given, exif });
        expect(skipped, where).toBe(0);
        expect(keptInk(template.layers), where).toEqual(seen.map(inkOf).map(withoutPicture));

        // Put on the same photo, on the same ground: the same things where they were, in
        // the same colours and pictures.
        const again = onGround(componentFromUserTemplate(template), at);
        const now = drawn(again);
        expect(now.map(inkOf), where).toEqual(seen.map(inkOf));
        expect(differences(now.map((node) => boxOn(again, node)), seen.map((node) => boxOn(was, node))), where).toEqual([]);
      }
    }
  });

  // The user's own, a line of the photo's that went into the margin (D4e: then a node of
  // the artboard) included: whatever is on the artboard, by where it is in the document.
  it("is what is on the artboard, as it is drawn; not what is on the photo, nor what was deleted", () => {
    const UNDER = { h: { edge: "left", d: 0.1 }, v: { edge: "bottom", d: 0.05 }, of: "parent" };
    const own = [
      createTextLayer({ id: "mine", text: "Mine", fontFamily: "Inter", fontSize: 30, fillColor: "#1a1a1a", autoColor: true, place: UNDER }),
      createTextLayer({ id: "tokyo", text: "Tokyo", fontFamily: "Inter", fontSize: 40, fillColor: "#ff3300", place: { ...UNDER, h: { edge: "center", d: 0 } } }),
      createImageLayer({
        id: "cam", source: { kind: "brand-logo", logoRef: { variant: "wordmark", kind: null, strict: false }, bind: "driver" },
        natural: { w: 300, h: 100 }, height: 0.05, place: { ...UNDER, h: { edge: "right", d: 0.3 } },
      }),
    ];
    const change = (doc) => {
      const framed = own.reduce(addPlaced, setHidden(doc, "lens", true));
      const node = createTextLayer({ id: "on-it", text: "On it", fontFamily: "Inter", fontSize: 40, anchor: { u: 0.5, v: 0.5 } });
      return addAttached(framed, { layerId: photoOf(framed).id, node });
    };
    const was = onGround(componentFromBuiltin({ id: "bar-id" }), { s1: { w: 6000, h: 4000 }, exif: CANON, bg: { mode: "solid", color: "#000000" }, light: 0.9, change });
    const { template, skipped } = userTemplateFromArtboard(was.doc, was.layout, given);
    expect(skipped).toBe(0);
    const texts = template.layers.filter(({ type }) => type === "text");
    expect(texts.map(({ text, tokenSource }) => tokenSource?.content ?? text)).toEqual(["{camera_model}", "Mine", "Tokyo"]);
    expect(texts.map(({ fillColor }) => fillColor)).toEqual(["#f4f4f4", "#f4f4f4", "#ff3300"]);
    expect(template.layers.filter(({ type }) => type === "sticker").map(({ logoRef }) => logoRef.color)).toEqual(["#ffffff", "#ffffff"]);
    expect(keptInk(template.layers)).toEqual(drawn(was).map(inkOf).map(withoutPicture));
    expect(JSON.stringify(template)).not.toMatch(/On it|RF50mm/);
  });
});

// A library's picture on the artboard, cropped, turned or with round corners, is as large and as
// it was seen once the template is put on again.
describe("a template saved with a picture that was edited", () => {
  const crop = { cx: 0.6, cy: 0.5, w: 0.2, h: 1 };
  const LUT = { id: "l", v: 1, kind: "lut", enabled: true, strength: 100, lut: { id: "gold", name: "Gold" } };
  it.each([
    ["cropped, with round corners", { geometry: { ...DEFAULT_GEOMETRY, crop }, style: { radius: 50 } }, 0],
    ["turned", { geometry: { ...DEFAULT_GEOMETRY, orient: { q: 1, flop: false } } }, 0],
    ["graded, which is left out", { adjustments: [LUT] }, 1],
    ["as it is", {}, 0],
  ])("%s", (_name, edits, ungraded) => {
    const s1 = { w: 6000, h: 4000 };
    const picture = createImageLayer({
      id: "cat", source: { kind: "file", path: "/cat.png" }, natural: { w: 900, h: 300 }, height: 0.1, ...edits,
      place: { h: { edge: "left", d: 0.1 }, v: { edge: "bottom", d: 0.05 }, of: "parent" },
    });
    const ground = { s1, exif: CANON, bg: { mode: "solid", color: "#000000" }, light: 0.9 };
    const was = onGround(componentFromBuiltin({ id: "bar-id" }), { ...ground, change: (doc) => addPlaced(doc, picture) });
    const saved = userTemplateFromArtboard(was.doc, was.layout, given);
    expect(saved).toMatchObject({ skipped: 0, ungraded });
    const now = onGround(componentFromUserTemplate(saved.template), ground);
    const seen = ({ layout }, id) => {
      const [[a, b, c, d]] = [layout.boxes[id].matrix];
      return [Math.hypot(a, b), Math.hypot(c, d)];
    };
    const element = now.layout.resolved.frame.find(({ source }) => source?.path === "/cat.png");
    seen(now, element.id).forEach((side, i) => expect(side).toBeCloseTo(seen(was, "cat")[i], 6));
    const { adjustments: _lut, ...kept } = edits;
    expect(lookOfPicture(element)).toEqual(lookOfPicture(kept));
    expect(validateDoc(now.doc, { forWrite: true })).toEqual([]);
  });
});

// Templates the app saved before keep working: those already in the file, and those of
// today's edit, which are written as before.
describe("a template saved before", () => {
  // As the file has one from before every size was kept (the glow, a sticker's shadow).
  const fromBefore = () => {
    const tpl = structuredClone(savedTemplate());
    for (const layer of tpl.layers) {
      if (!layer.sizeS) continue;
      delete layer.sizeS.glowBlur;
      if (layer.type === "sticker") delete layer.sizeS;
    }
    return tpl;
  };

  it.each([["as it is saved now", savedTemplate()], ["from before", fromBefore()]])("is put on as it was, and saved again of that it is where it was and in the colours it is drawn in: %s", (_name, old) => {
    for (const [ground, bg, light] of [GROUNDS[0], GROUNDS[1]]) {
      const at = { s1: { w: 6000, h: 4000 }, exif: CANON, bg, light };
      const was = onGround(componentFromUserTemplate(old), at);
      const { template } = userTemplateFromArtboard(was.doc, was.layout, given);
      // The same kind of file.
      expect(Object.keys(template).sort(), ground).toEqual(Object.keys(old).sort());
      expect(Object.keys(template.canvas).sort(), ground).toEqual(Object.keys(old.canvas).sort());
      expect(template.layers.map(({ type }) => type), ground).toEqual(old.layers.map(({ type }) => type));
      for (const [i, layer] of template.layers.entries()) {
        expect(Object.keys(layer).filter((key) => !(key in old.layers[i])), `${ground}, ${i}`).toEqual(layer.type === "sticker" && !old.layers[i].sizeS ? ["sizeS"] : []);
      }
      const again = onGround(componentFromUserTemplate(template), at);
      expect(drawn(again).map(inkOf), ground).toEqual(drawn(was).map(inkOf));
      expect(differences(drawn(again).map((node) => boxOn(again, node)), drawn(was).map((node) => boxOn(was, node))), ground).toEqual([]);
    }
  });
});
