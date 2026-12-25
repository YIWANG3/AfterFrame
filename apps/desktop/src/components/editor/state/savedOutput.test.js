import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createGroup } from "../../../../shared/editDocument.mjs";
import { geometryFromLegacy } from "../../../../shared/editGeometry.mjs";
import { setExportScale } from "../doc/artboardCommands";
import { boardOf, setBoardChildren, setNodeFields } from "../doc/commands";
import { detachFrame, setHidden } from "../doc/frameCommands";
import { gathered } from "../doc/nodeTree";
import { attachToImage, detachFromImage } from "../doc/reparent";
import { setSliceCount } from "../doc/slices";
import { savedScaleOf } from "../render/renderPlan";
import { framed, openBoard, ownText } from "../doc/testing/boardEdit";
import { EXIF, envOf, logoOfNeed, stubbedDocument } from "../doc/testing/todaysFrame";
import { createCrossings } from "../doc/crossings";
import { resolveArtboard } from "../doc/layout";
import { createTransition } from "../doc/transition";
import { savedEdit, savedGroups } from "../render/saveArgs";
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
    ["an artboard turned, its ratio in numbers", { canvasAspect: { w: 1, h: 1.5 } }],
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

  it("takes a ratio in numbers for the one in words", () => {
    expect(same({ canvasAspect: { w: 1, h: 1.5 } }, { canvasAspect: "1:1.5" })).toBe(true);
    expect(same({ canvasAspect: { w: 1, h: 1.5 } }, { canvasAspect: { w: 1.5, h: 1 } })).toBe(false);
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

  // On the photo `a`, `b` and in a group in theirs `c`; in the margin `d`, and `off` wholly off it.
  describe("with groups", () => {
    const flat = () => openBoard().margins({ bottom: 0.3 })
      .attach(ownText({ id: "a", x: 0.2, y: 0.5 })).attach(ownText({ id: "b", x: 0.5, y: 0.5 })).attach(ownText({ id: "c", x: 0.8, y: 0.5 }))
      .add(ownText({ id: "d" }), ownText({ id: "off", y: 3 }));
    const grouped = (g, h) => (doc) => gathered(gathered(doc, ["c"], createGroup({ id: "h", ...h })), ["a", "b", "h"], createGroup({ id: "g", ...g }));
    const grouping = (edit, isAgain) => {
      const transition = createTransition({ s1, blobs: edit.blobs, env: () => env });
      const { doc } = edit;
      const offBoard = transition.offBoardOf(doc);
      return outputOf(savedEdit({
        state: transition.state(doc), layers: transition.layers(doc), groups: savedGroups(doc, { offBoard, isAgain }), depthFeather: 0.3, layout: transition.layoutOf(doc), offBoard,
      }));
    };
    const same = (one, other, { isAgain = false } = {}) => sameOutput(grouping(flat().run(one), isAgain), grouping(flat().run(other), isAgain));
    const none = (doc) => doc;
    const fields = (id, patch) => (doc) => setNodeFields(grouped()(doc), id, patch);

    it("is the same grouped or not, as long as no group is seen through: named, locked, one in another or empty", () => {
      expect(same(none, grouped())).toBe(true);
      expect(same(none, grouped({ name: "Sky", locked: true }))).toBe(true);
      expect(same(none, (doc) => gathered(doc, ["d"], createGroup({ id: "k" })))).toBe(true);
      expect(grouping(flat(), false).groups).toBe(null);
      expect(grouping(flat().run(grouped()), false).groups).toBe(null);
    });

    it("is another with one that is seen through, or has something else in it", () => {
      const half = grouped({ opacity: 50 });
      expect(same(none, half)).toBe(false);
      expect(same(half, half)).toBe(true);
      expect(same(half, grouped({ opacity: 50, name: "Sky", locked: true }))).toBe(true);
      expect(same(half, grouped({ opacity: 40 }))).toBe(false);
      expect(same(half, grouped({}, { opacity: 50 }))).toBe(false);
      expect(same(half, (doc) => gathered(doc, ["a", "b"], createGroup({ id: "g", opacity: 50 })))).toBe(false);
      // Each of its own opacity is something else where they are over one another.
      expect(same(half, (doc) => ["a", "b", "c"].reduce((now, id) => setNodeFields(now, id, { opacity: 50 }), doc))).toBe(false);
    });

    it("counts nothing of a group that draws nothing: hidden, in a hidden one, empty, or with all in it hidden or off the artboard", () => {
      const without = (doc) => setNodeFields(doc, "c", { visible: false });
      expect(same(without, grouped({}, { opacity: 50, visible: false }))).toBe(true);
      expect(same(without, (doc) => without(grouped({}, { opacity: 50 })(doc)))).toBe(true);
      expect(grouping(flat().run(grouped({ visible: false, opacity: 50 }, { opacity: 50 })), false).groups).toBe(null);
      expect(same(none, (doc) => gathered(doc, ["off"], createGroup({ id: "k", opacity: 50 })))).toBe(true);
      expect(same(none, (doc) => setBoardChildren(doc, [...boardOf(doc).children, createGroup({ id: "k", opacity: 50 })]))).toBe(true);
    });

    // An edit made again from its original is kept with its file as it is grouped.
    it("is another of an edit made again from its original, however it is grouped or its groups are called, locked or hidden", () => {
      const again = { isAgain: true };
      expect(same(none, none, again)).toBe(true);
      expect(same(grouped(), grouped(), again)).toBe(true);
      expect(same(none, grouped(), again)).toBe(false);
      expect(same(grouped(), (doc) => gathered(doc, ["a", "b", "c"], createGroup({ id: "g" })), again)).toBe(false);
      for (const patch of [{ name: "Sky" }, { locked: true }, { opacity: 50 }, { visible: false }]) expect(same(grouped(), fields("g", patch), again), JSON.stringify(patch)).toBe(false);
      // The name of a group that is not seen, and what is hidden in one, too.
      const hidden = fields("h", { visible: false });
      const without = (doc) => setNodeFields(grouped()(doc), "c", { visible: false });
      expect(same(without, (doc) => setNodeFields(without(doc), "h", { visible: false }), again)).toBe(false);
      const off = (ids) => (doc) => gathered(doc, ids, createGroup({ id: "k" }));
      expect(same(off(["d"]), off(["d", "off"]), again)).toBe(false);
      expect(same(hidden, (doc) => setNodeFields(hidden(doc), "h", { name: "Sky" }), again)).toBe(false);
      expect(same((doc) => gathered(setNodeFields(doc, "b", { visible: false }), ["a", "b"], createGroup({ id: "g" })), (doc) => gathered(setNodeFields(doc, "b", { visible: false }), ["a"], createGroup({ id: "g" })), again)).toBe(false);
      // Made again as it was, by another id.
      expect(same(grouped(), (doc) => gathered(gathered(doc, ["c"], createGroup({ id: "other" })), ["a", "b", "other"], createGroup({ id: "another" })), again)).toBe(true);
    });

    // It goes with the photo from then on, or stays where it is on the artboard: that is in the
    // recipe, though it looks the same.
    it("is another of one made again from its original with a layer put on the photo or taken off it", () => {
      const moved = (command, id) => (doc) => command(doc, [id], { ...openBoard().set(doc).board.contextOf(doc), env, crossings: createCrossings() });
      const again = { isAgain: true };
      for (const [name, command] of [["off", moved(detachFromImage, "c")], ["on", moved(attachToImage, "d")]]) {
        expect(same(none, command), name).toBe(true);
        expect(same(none, command, again), name).toBe(false);
        expect(same(command, command, again), name).toBe(true);
      }
    });

    // Closing would lose it: what is stored with the file is the document, seen or not.
    it("is another of one made again from its original by all its recipe keeps, though the picture is the same", () => {
      const again = { isAgain: true };
      const hidden = fields("g", { visible: false });
      const inHidden = (patch) => (doc) => setNodeFields(hidden(doc), "a", patch);
      for (const [name, before, after] of [
        ["the words of a layer in a hidden group", hidden, inHidden({ text: "Other" })],
        ["its size", hidden, inHidden({ fontSize: 90 })],
        ["its own eye", hidden, inHidden({ visible: false })],
        ["the words of a layer that is hidden itself", inHidden({ visible: false }), inHidden({ visible: false, text: "Other" })],
        ["a layer's name", none, (doc) => setNodeFields(doc, "a", { name: "Title" })],
        ["its lock", none, (doc) => setNodeFields(doc, "a", { locked: true })],
        ["a layer off the artboard, turned", none, (doc) => setNodeFields(doc, "off", { rotation: 20 })],
        ["how it is split", none, (doc) => setSliceCount(doc, 4, resolveArtboard(doc, env))],
      ]) {
        expect(same(before, before, again), name).toBe(true);
        expect(same(before, after, again), name).toBe(false);
        expect(same(before, after), name).toBe(true);
      }
    });

    it("is another of one made again from its original with its frame taken apart, though the frame says nothing", () => {
      env = { ...envOf(EXIF.none), version: 1 };
      const edit = framed("palette-card", { exif: EXIF.none });
      const whole = grouping(edit, true);
      const drawn = grouping(edit, false);
      expect(sameOutput(grouping(framed("palette-card", { exif: EXIF.none }), true), whole)).toBe(true);
      edit.run((doc) => detachFrame(doc, { env, seen: resolveArtboard(doc, env), idOf: (key) => key, groupId: "k" }));
      expect(sameOutput(grouping(edit, false), drawn)).toBe(true);
      expect(sameOutput(grouping(edit, true), whole)).toBe(false);
    });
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
    expect(sameOutput(outputOf({ ...opened, rendition: "s2" }), UNEDITED)).toBe(false); // a repaint and nothing else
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
