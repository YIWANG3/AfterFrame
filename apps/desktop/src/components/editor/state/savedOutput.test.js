import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { geometryFromLegacy } from "../../../../shared/editGeometry.mjs";
import { setExportScale } from "../doc/artboardCommands";
import { setHidden } from "../doc/frameCommands";
import { savedScaleOf } from "../render/renderPlan";
import { framed, openBoard, ownText } from "../doc/testing/boardEdit";
import { EXIF, envOf, logoOfNeed, stubbedDocument } from "../doc/testing/todaysFrame";
import { createTransition } from "../doc/transition";
import { savedEdit } from "../render/saveArgs";
import { UNEDITED, outputOf, sameOutput } from "./savedOutput";

const CAMERA = { id: "sony-a7-iv", fit: "fill", rotation: "auto", layout: "screen" };
const PAD = { top: 0, right: 0, bottom: 0.1, left: 0 };
const NO_PAD = { top: 0, right: 0, bottom: 0, left: 0 };
const text = (patch) => ({ id: "t1", type: "text", text: "hi", x: 0.5, y: 0.5, style: { size: 40 }, ...patch });

// What the editor gives Overwrite of a photo as it was opened (savedEdit, with the depth field).
const opened = {
  quarterTurns: 0, freeAngle: 0, flipX: false, flipY: false, normalizedCrop: { x: 0, y: 0, width: 1, height: 1 },
  canvasPad: NO_PAD, canvasBg: { mode: "solid", color: "#ffffff" }, canvasAspect: null,
  canvasPhoto: null, canvasMockup: null, layers: [], isLayerRenderable: () => true,
  depthField: null, depthFeather: 0.3, lut: null,
};
const field = () => ({ canvas: {}, fw: 4, fh: 4 });
const isUnedited = (patch) => sameOutput(outputOf({ ...opened, ...patch }), UNEDITED);

describe("what a save puts in the file", () => {
  it("is the photo's own picture before anything is edited", () => {
    expect(isUnedited({})).toBe(true);
    expect(isUnedited({ normalizedCrop: null })).toBe(true);
  });

  for (const [name, patch] of [
    ["a turn", { quarterTurns: 1 }],
    ["a mirror", { flipX: true }],
    ["an angle", { freeAngle: 0.1 }],
    ["a crop", { normalizedCrop: { x: 0, y: 0, width: 0.99, height: 1 } }],
    ["a crop of a thousandth", { normalizedCrop: { x: 0, y: 0, width: 0.999, height: 1 } }],
    ["a margin", { canvasPad: PAD }],
    ["a camera, its margins its own", { canvasMockup: CAMERA }],
    ["a canvas ratio", { canvasAspect: "1:1" }],
    // A template's scrim is a wash on the photo by now (doc/legacy.js).
    ["a scrim", { layers: [{ id: "scrim", type: "overlay", mode: "gradient", edge: "bottom", coverage: 0.4, opacity: 60 }] }],
    ["a layer", { layers: [text()] }],
    ["a LUT", { lut: { id: "warm", strength: 1 } }],
    ["a faint LUT", { lut: { id: "warm", strength: 0.01 } }],
  ]) {
    it(`is another with ${name}`, () => expect(isUnedited(patch)).toBe(false));
  }

  for (const [name, patch] of [
    ["four quarter turns", { quarterTurns: 4 }],
    ["a half turn and both mirrors", { quarterTurns: 2, flipX: true, flipY: true }],
    ["a crop laid out again", { normalizedCrop: { x: 1e-7, y: 0, width: 1 - 2e-7, height: 1 } }],
    ["a background with no margin", { canvasBg: { mode: "blur", color: "#000000" } }],
    ["a LUT at zero", { lut: { id: "warm", strength: 0 } }],
    ["a layer that is not drawn", { layers: [text()], isLayerRenderable: () => false }],
    ["a depth map nothing uses", { depthField: field(), layers: [] }],
  ]) {
    it(`is the same with ${name}`, () => expect(isUnedited(patch)).toBe(true));
  }

  const same = (a, b) => sameOutput(outputOf({ ...opened, ...a }), outputOf({ ...opened, ...b }));

  it("goes by the layers' values, in their order", () => {
    expect(same({ layers: [text()] }, { layers: [text()] })).toBe(true);
    expect(same({ layers: [text({ rotation: undefined })] }, { layers: [text()] })).toBe(true);
    expect(same({ layers: [text()] }, { layers: [text({ style: { size: 41 } })] })).toBe(false);
    expect(same({ layers: [text({ id: "a" }), text({ id: "b" })] }, { layers: [text({ id: "b" }), text({ id: "a" })] })).toBe(false);
  });

  // A layer's name is the panel's, and drawn nowhere: a renamed one is the same output.
  it("not by a layer's name", () => {
    const sticker = text({ type: "sticker", stickerPath: "/cat.png", sourceLabel: "猫" });
    expect(same({ layers: [sticker] }, { layers: [{ ...sticker, sourceLabel: "Mine" }] })).toBe(true);
    expect(same({ layers: [sticker] }, { layers: [{ ...sticker, sourceLabel: null }] })).toBe(true);
    expect(same({ layers: [text({ sourceLabel: "Sky" })] }, { layers: [text()] })).toBe(true);
    expect(same({ layers: [sticker] }, { layers: [{ ...sticker, stickerPath: "/dog.png" }] })).toBe(false);
    expect(isUnedited({ layers: [text({ sourceLabel: "Sky" })], isLayerRenderable: () => false })).toBe(true);
  });

  // Turned there and back, or undone and done again, a layer is read off its place on the photo.
  it("takes a layer's number that ends in another digit for the same one", () => {
    const layer = text({ fontSize: 97, x: 0.3 });
    expect(same({ layers: [layer] }, { layers: [{ ...layer, fontSize: 96.99999999999999, x: 0.30000000000000004 }] })).toBe(true);
    const [edge, large] = [{ ...layer, x: 0 }, { ...layer, fontSize: 30000 }];
    expect(same({ layers: [edge] }, { layers: [{ ...edge, x: 1e-17 }] })).toBe(true);
    expect(same({ layers: [large] }, { layers: [{ ...large, fontSize: 30000.00001 }] })).toBe(true);
    expect(same({ layers: [layer] }, { layers: [{ ...layer, fontSize: 97.00001 }] })).toBe(false);
    expect(same({ layers: [layer] }, { layers: [{ ...layer, x: 0.30000001 }] })).toBe(false);
    expect(same({ layers: [layer] }, { layers: [{ ...layer, x: NaN }] })).toBe(false);
  });

  it("counts the background and the photo's corners once there is a margin", () => {
    expect(same({ canvasPad: PAD }, { canvasPad: PAD, canvasBg: { mode: "solid", color: "#000000" } })).toBe(false);
    expect(same({ canvasPad: PAD, canvasPhoto: { radius: 0.02 } }, { canvasPad: PAD, canvasPhoto: { radius: 0.04 } })).toBe(false);
    expect(same({ canvasPhoto: { radius: 0.02 } }, { canvasPhoto: { radius: 0.04 } })).toBe(true);
  });

  it("counts the LUT's strength", () => {
    expect(same({ lut: { id: "warm", strength: 1 } }, { lut: { id: "warm", strength: 0.5 } })).toBe(false);
    expect(same({ lut: { id: "warm", strength: 1 } }, { lut: { id: "warm", strength: 1 } })).toBe(true);
  });

  it("counts which version of the LUT's file it is, while the LUT shows", () => {
    const by = (lutRevision, strength = 1) => ({ lut: { id: "warm", strength }, lutRevision });
    expect(same(by("1"), by("1"))).toBe(true);
    expect(same(by("1"), by("2"))).toBe(false);
    expect(same(by("1", 0), by("2", 0))).toBe(true);
  });

  it("counts how the camera shows it", () => {
    expect(same({ canvasMockup: CAMERA }, { canvasMockup: { ...CAMERA, layout: "stack" } })).toBe(false);
  });

  it("counts the depth map and its softness for a layer behind something", () => {
    const layers = [text({ zPosition: 0.5 })];
    const depthField = field();
    expect(same({ layers, depthField }, { layers, depthField })).toBe(true);
    expect(same({ layers, depthField }, { layers })).toBe(false);
    expect(same({ layers, depthField }, { layers, depthField: field() })).toBe(false);
    expect(same({ layers, depthField }, { layers, depthField, depthFeather: 0.6 })).toBe(false);
    expect(same({ depthField }, { depthField, depthFeather: 0.6 })).toBe(true);
  });
});

// What is drawn of a document (render/saveArgs.savedEdit), not the document: what is not
// seen does not count, and a picture that is another does.
describe("what a save of a document puts in the file", () => {
  const s1 = { w: 6000, h: 4000 };
  let env;
  beforeEach(() => {
    vi.stubGlobal("document", stubbedDocument());
    env = { ...envOf(EXIF["Canon R5"]), version: 1 };
  });
  afterEach(() => vi.unstubAllGlobals());
  const outputOfDoc = (edit, transition = createTransition({ s1, blobs: edit.blobs, env: () => env })) => {
    const { doc } = edit;
    return outputOf(savedEdit({ state: transition.state(doc), layers: transition.layers(doc), depthFeather: 0.3, layout: transition.layoutOf(doc) }));
  };

  it("is the photo's own picture once every element of a template over the photo is deleted", () => {
    const edit = framed("overlay-exif");
    expect(sameOutput(outputOfDoc(edit), UNEDITED)).toBe(false);
    for (const key of ["scrim", "logo", "exif"]) edit.run((doc) => setHidden(doc, key, true));
    expect(sameOutput(outputOfDoc(edit), UNEDITED)).toBe(true);
  });

  it("is the same with what the user moved wholly off the artboard, and not with what is partly on it", () => {
    const edit = openBoard().margins({ bottom: 0.3 });
    const margins = outputOfDoc(edit);
    expect(sameOutput(outputOfDoc(edit.add(ownText({ y: 3 }))), margins)).toBe(true);
    expect(sameOutput(outputOfDoc(edit.change("mine", { y: 1.3 })), margins)).toBe(false);
  });

  // U2: the size it is saved at, as it is saved (renderPlan.savedScaleOf), which EditorOverlay
  // gives savedEdit: Overwrite tells a change of size alone.
  const scaledOutputOf = (edit) => {
    const { doc } = edit;
    const transition = createTransition({ s1, blobs: edit.blobs, env: () => env });
    const layout = transition.layoutOf(doc);
    const exportScale = savedScaleOf(doc, layout, s1);
    return outputOf(savedEdit({ state: transition.state(doc), layers: transition.layers(doc), depthFeather: 0.3, layout, exportScale }));
  };
  const LONG = (px) => ({ mode: "long-edge", px });

  it("is another at a size of its own, and the photo's own past the photo's size", () => {
    const edit = openBoard();
    expect(sameOutput(scaledOutputOf(edit), UNEDITED)).toBe(true);
    edit.run((doc) => setExportScale(doc, LONG(2048)));
    expect(scaledOutputOf(edit).scale).toEqual(LONG(2048));
    expect(sameOutput(scaledOutputOf(edit), UNEDITED)).toBe(false);
    edit.run((doc) => setExportScale(doc, LONG(4096)));
    expect(sameOutput(scaledOutputOf(edit), UNEDITED)).toBe(false);
    for (const px of [6000, 8192]) {
      edit.run((doc) => setExportScale(doc, LONG(px)));
      expect(sameOutput(scaledOutputOf(edit), UNEDITED)).toBe(true);
    }
    edit.run((doc) => setExportScale(doc, { mode: "native" }));
    expect(sameOutput(scaledOutputOf(edit), UNEDITED)).toBe(true);
  });

  it("is the photo's own but for the crop at a long edge of 2048 cropped below 2048", () => {
    const crop = geometryFromLegacy({ normalizedCrop: { x: 0.1, y: 0.2, width: 0.3, height: 0.5 } }); // 1800 × 2000
    const scaled = openBoard();
    scaled.run((doc) => setExportScale(doc, LONG(2048)));
    expect(sameOutput(scaledOutputOf(scaled), UNEDITED)).toBe(false);
    scaled.geometry(crop);
    const cropped = openBoard().geometry(crop);
    expect(sameOutput(scaledOutputOf(scaled), scaledOutputOf(cropped))).toBe(true);
    expect(sameOutput({ ...scaledOutputOf(scaled), crop: UNEDITED.crop }, UNEDITED)).toBe(true);
    expect(sameOutput(scaledOutputOf(scaled), UNEDITED)).toBe(false);
  });

  it("is another at a size of its own given as savedEdit's, whatever is stored", () => {
    expect(sameOutput(outputOf({ ...opened, exportScale: LONG(2048) }), UNEDITED)).toBe(false);
    expect(sameOutput(outputOf({ ...opened, exportScale: { mode: "width", px: 1000 } }), UNEDITED)).toBe(false);
    for (const exportScale of [null, { mode: "native" }, { mode: "factor", k: 1 }]) {
      expect(sameOutput(outputOf({ ...opened, exportScale }), UNEDITED)).toBe(true);
    }
  });

  it("is another of another picture of the photo, where it says which it is of", () => {
    expect(sameOutput(outputOf({ ...opened, rendition: null }), UNEDITED)).toBe(true);
    const neutral = outputOf({ ...opened, rendition: "raw-neutral" });
    expect(sameOutput(neutral, outputOf({ ...opened, rendition: "raw-neutral" }))).toBe(true);
    expect(sameOutput(neutral, outputOf({ ...opened, rendition: "raw-hd" }))).toBe(false);
  });

  it("is another when the camera's logo is another, which the document is not", () => {
    const edit = framed("bar-id");
    const transition = createTransition({ s1, blobs: edit.blobs, env: () => env });
    const before = outputOfDoc(edit, transition);
    const doc = edit.doc;
    env = { ...env, version: 2, logoImage: (need) => ({ ...logoOfNeed(need), src: "data:another" }) };
    expect(edit.doc).toBe(doc);
    expect(sameOutput(outputOfDoc(edit, transition), before)).toBe(false);
    expect(sameOutput(outputOfDoc(edit, transition), outputOfDoc(edit, transition))).toBe(true);
  });
});
