import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createImageLayer, createTextLayer } from "../../../../shared/editDocument.mjs";
import { FRAME_TEMPLATES } from "../frameTemplates";
import { outputGeometry, templateFromLayers } from "../frameUserTemplates";
import { BASE_STATE } from "../state/editorStateModel";
import { createDefaultLayer, createOverlayLayer, createStickerLayer } from "../textState";
import { componentFromUserTemplate } from "./components";
import { resolveArtboard } from "./layout";
import { docFromLegacy } from "./legacy";
import { photoDoc } from "./photoDoc";
import { EXIF, SHAPES, differences, envOf, measure, s1Of, savedTemplate, stubbedDocument, todaysBuiltin, todaysUser } from "./testing/todaysFrame";
import { userTemplateFromArtboard } from "./userTemplate";

beforeAll(() => { vi.stubGlobal("document", stubbedDocument()); });
afterAll(() => vi.unstubAllGlobals());

const CANON = EXIF["Canon R5"];
const blobs = { put: () => "sha1", get: () => "data:" };
const given = { id: "user:2", name: "Saved", measure, exif: CANON };

// A frame as the editor has it, saved by way of its document.
function saveOf({ canvas, layers }, s1, { userTemplates = [], normalizedCrop = null, geometry = {}, exif = CANON } = {}) {
  const env = envOf(exif);
  const doc = docFromLegacy({ editorState: { ...geometry, canvas: { ...BASE_STATE.canvas, ...canvas } }, layers }, { normalizedCrop, s1, blobs, frame: "instance", env, userTemplates });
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
      // The photo's own camera is saved as whichever is the photo's.
      const theirs = saveToday({ canvas: { ...canvas, mockup: mockup && { ...mockup, id: "auto" } }, layers, layoutPad: canvas.layoutPad }, s1);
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
