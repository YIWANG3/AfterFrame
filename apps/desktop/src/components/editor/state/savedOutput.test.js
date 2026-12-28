import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_GEOMETRY, createGroup } from "../../../../shared/editDocument.mjs";
import { d4FromLegacy, geometryFromLegacy } from "../../../../shared/editGeometry.mjs";
import { setExportScale } from "../doc/artboardCommands";
import { createBoardLayout } from "../doc/boardLayout";
import { setLut } from "../doc/canvasCommands";
import { DEPTH_MASK_ID, boardOf, photoOf, setBoardChildren, setNodeFields } from "../doc/commands";
import { detachFrame, setHidden } from "../doc/frameCommands";
import { anchoredAt, attachNode, newPicture, newText, newWash } from "../doc/newNodes";
import { gathered } from "../doc/nodeTree";
import { setPictureCrop, setPictureLut } from "../doc/pictureEdits";
import { attachToImage, detachFromImage } from "../doc/reparent";
import { setSliceCount } from "../doc/slices";
import { savedScaleOf } from "../render/renderPlan";
import { framed, openBoard, ownSticker, ownText } from "../doc/testing/boardEdit";
import { EXIF, envOf, logoOfNeed, stubbedDocument } from "../doc/testing/todaysFrame";
import { createCrossings } from "../doc/crossings";
import { resolveArtboard } from "../doc/layout";
import { savedEdit, savedGroups } from "../render/saveArgs";
import { UNEDITED, outputOf, sameOutput } from "./savedOutput";

const CAMERA = { id: "sony-a7-iv", fit: "fill", rotation: "auto", layout: "screen" };
const PAD = { top: 0, right: 0, bottom: 0.1, left: 0 };
const NO_PAD = { top: 0, right: 0, bottom: 0, left: 0 };
const text = (patch) => ({ id: "t1", type: "text", text: "hi", x: 0.5, y: 0.5, style: { size: 40 }, z: 1, ...patch });
const turned = (patch) => ({ orient: d4FromLegacy(patch) });

// What the editor gives Overwrite of a photo as it was opened (savedEdit, with the depth field).
const opened = {
  orient: { q: 0, flop: false }, angle: 0, crop: { x: 0, y: 0, width: 1, height: 1 },
  pad: NO_PAD, fill: { color: "#ffffff", kind: "solid" }, aspect: null, style: null, camera: null, leaves: [],
  depthField: null, depthFeather: 0.3, lut: null,
};
const field = () => ({ canvas: {}, fw: 4, fh: 4 });
const isUnedited = (patch) => sameOutput(outputOf({ ...opened, ...patch }), UNEDITED);

describe("what a save puts in the file", () => {
  it("is the photo's own picture before anything is edited", () => {
    expect(isUnedited({})).toBe(true);
    expect(isUnedited({ crop: null })).toBe(true);
  });

  for (const [name, patch] of [
    ["a turn", turned({ quarterTurns: 1 })],
    ["a mirror", turned({ flipX: true })],
    ["an angle", { angle: 0.1 }],
    ["a crop", { crop: { x: 0, y: 0, width: 0.99, height: 1 } }],
    ["a crop of a thousandth", { crop: { x: 0, y: 0, width: 0.999, height: 1 } }],
    ["a margin", { pad: PAD }],
    ["a camera, its margins its own", { camera: CAMERA }],
    ["a canvas ratio", { aspect: "1:1" }],
    ["an artboard turned, its ratio in numbers", { aspect: { w: 1, h: 1.5 } }],
    ["round corners, without a margin", { style: { radius: 1, shadow: 0 } }],
    // A template's scrim is a wash on the photo.
    ["a scrim", { leaves: [{ id: "scrim", type: "shape", mode: "gradient", edge: "bottom", coverage: 0.4, opacity: 60 }] }],
    ["a leaf", { leaves: [text()] }],
    ["a LUT", { lut: { id: "warm", strength: 1 } }],
    ["a faint LUT", { lut: { id: "warm", strength: 0.01 } }],
  ]) {
    it(`is another with ${name}`, () => expect(isUnedited(patch)).toBe(false));
  }

  for (const [name, patch] of [
    ["four quarter turns", turned({ quarterTurns: 4 })],
    ["a half turn and both mirrors", turned({ quarterTurns: 2, flipX: true, flipY: true })],
    ["a crop laid out again", { crop: { x: 1e-7, y: 0, width: 1 - 2e-7, height: 1 } }],
    ["a background with no margin", { fill: { color: "#000000", kind: "derived", from: "photo", mode: "blur" } }],
    ["a shadow and an inner border with no margin", { style: { radius: 0, shadow: 40, innerBorderWidth: 20 } }],
    ["a LUT at zero", { lut: { id: "warm", strength: 0 } }],
    ["a depth map nothing uses", { depthField: field(), leaves: [] }],
  ]) {
    it(`is the same with ${name}`, () => expect(isUnedited(patch)).toBe(true));
  }

  const same = (a, b) => sameOutput(outputOf({ ...opened, ...a }), outputOf({ ...opened, ...b }));

  it("goes by the leaves' values, in their order", () => {
    expect(same({ leaves: [text()] }, { leaves: [text()] })).toBe(true);
    for (const none of [undefined, null]) expect(same({ leaves: [text({ rotation: none })] }, { leaves: [text()] })).toBe(true);
    expect(same({ leaves: [text()] }, { leaves: [text({ style: { size: 41 } })] })).toBe(false);
    expect(same({ leaves: [text({ id: "a" }), text({ id: "b" })] }, { leaves: [text({ id: "b" }), text({ id: "a" })] })).toBe(false);
  });

  // Turned there and back, or undone and done again, a leaf is worked out from its place on the photo.
  it("takes a leaf's number that ends in another digit for the same one", () => {
    const leaf = text({ fontSize: 97, x: 0.3 });
    expect(same({ leaves: [leaf] }, { leaves: [{ ...leaf, fontSize: 96.99999999999999, x: 0.30000000000000004 }] })).toBe(true);
    const [edge, large] = [{ ...leaf, x: 0 }, { ...leaf, fontSize: 30000 }];
    expect(same({ leaves: [edge] }, { leaves: [{ ...edge, x: 1e-17 }] })).toBe(true);
    expect(same({ leaves: [large] }, { leaves: [{ ...large, fontSize: 30000.00001 }] })).toBe(true);
    expect(same({ leaves: [leaf] }, { leaves: [{ ...leaf, fontSize: 97.00001 }] })).toBe(false);
    expect(same({ leaves: [leaf] }, { leaves: [{ ...leaf, x: 0.30000001 }] })).toBe(false);
    expect(same({ leaves: [leaf] }, { leaves: [{ ...leaf, x: NaN }] })).toBe(false);
  });

  it("counts the background and all of the photo's style once there is a margin, or round corners", () => {
    const black = { fill: { color: "#000000", kind: "solid" } };
    for (const framed of [{ pad: PAD }, { style: { radius: 2, shadow: 0 } }]) expect(same(framed, { ...framed, ...black })).toBe(false);
    for (const around of [{ pad: PAD }, {}]) {
      expect(same({ ...around, style: { radius: 2 } }, { ...around, style: { radius: 4 } })).toBe(false);
      expect(same({ ...around, style: { radius: 2 } }, { ...around, style: { radius: 0 } })).toBe(false);
    }
    expect(same({ pad: PAD, style: { shadow: 2 } }, { pad: PAD, style: { shadow: 4 } })).toBe(false);
    expect(same({ style: { shadow: 2 } }, { style: { shadow: 4 } })).toBe(true);
    expect(same({}, black)).toBe(true);
  });

  it("goes by what a background is, not by whose photo it says it is made of", () => {
    const blurred = (patch) => ({ pad: PAD, fill: { blur: 40, kind: "derived", from: "photo", mode: "blur", ...patch } });
    expect(same(blurred(), blurred({ from: "another" }))).toBe(true);
    expect(same(blurred(), blurred({ mode: "palette" }))).toBe(false);
    expect(same(blurred(), blurred({ blur: 41 }))).toBe(false);
    expect(same(blurred(), { pad: PAD, fill: null })).toBe(false);
  });

  it("takes a ratio in numbers for the one in words", () => {
    expect(same({ aspect: { w: 1, h: 1.5 } }, { aspect: "1:1.5" })).toBe(true);
    expect(same({ aspect: { w: 1, h: 1.5 } }, { aspect: { w: 1.5, h: 1 } })).toBe(false);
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
    expect(same({ camera: CAMERA }, { camera: { ...CAMERA, layout: "stack" } })).toBe(false);
  });

  it("counts the depth map and its softness for a leaf behind something", () => {
    const leaves = [text({ z: 0.5 })];
    const depthField = field();
    expect(same({ leaves, depthField }, { leaves, depthField })).toBe(true);
    expect(same({ leaves, depthField }, { leaves })).toBe(false);
    expect(same({ leaves, depthField }, { leaves, depthField: field() })).toBe(false);
    expect(same({ leaves, depthField }, { leaves, depthField, depthFeather: 0.6 })).toBe(false);
    expect(same({ depthField }, { depthField, depthFeather: 0.6 })).toBe(true);
    expect(same({ leaves: [text()], depthField }, { leaves: [text()], depthField: field(), depthFeather: 0.6 })).toBe(true); // in front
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
  const boardLayoutOf = (edit) => createBoardLayout({ s1, blobs: edit.blobs, env: () => env });
  const savedOf = ({ doc }, board, { isAgain = false, versionOf } = {}) => {
    const offBoard = board.offBoardOf(doc);
    return savedEdit({ ...board.contextOf(doc), doc, offBoard, groups: savedGroups(doc, { offBoard, isAgain }), depthFeather: 0.3, versionOf });
  };
  const outputOfDoc = (edit, board = boardLayoutOf(edit), options) => outputOf(savedOf(edit, board, options));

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

  // A name is the panel's, and drawn nowhere: a renamed layer is the same output.
  it("is the same with another name, and what is hidden is nothing of it", () => {
    const edit = openBoard().attach(ownText({ id: "a", y: 0.5 })).attach(ownSticker({ y: 0.5 }));
    const before = outputOfDoc(edit);
    expect(before.leaves.map(({ id }) => id)).toEqual(["a", "cat"]);
    for (const name of ["Mine", null]) expect(sameOutput(outputOfDoc(edit.run((doc) => setNodeFields(doc, "cat", { name }))), before)).toBe(true);
    expect(sameOutput(outputOfDoc(edit.run((doc) => setNodeFields(doc, "a", { name: "Sky" }))), before)).toBe(true);
    const another = edit.run((doc) => setNodeFields(doc, "cat", { source: { kind: "file", path: "/dog.png" } }));
    expect(sameOutput(outputOfDoc(another), before)).toBe(false);
    for (const id of ["a", "cat"]) edit.run((doc) => setNodeFields(doc, id, { visible: false }));
    expect(sameOutput(outputOfDoc(edit), UNEDITED)).toBe(true);
  });

  // Drawn the same, and an edit all the same: closing would lose what it was made of.
  it("counts what words are bound to, which logo a picture is and how handwriting was made, though all are drawn the same", () => {
    const outputWith = (node) => outputOfDoc(openBoard().attach({ x: 0.5, y: 0.5, ...node }));
    const says = (node, patch) => sameOutput(outputWith(node), outputWith({ ...node, ...patch }));
    const words = { ...newText({ text: "EOS R5" }, { id: "a" }), bind: { content: "{camera_model}", from: "photo", resolved: "EOS R5" } };
    expect(outputWith(words).leaves[0].text).toBe("Canon EOS R5"); // as they are laid out, and not the ones it says
    expect(says({ ...words, text: "Canon EOS R5" }, { bind: null })).toBe(false);
    expect(says(words, { text: "Another", bind: { ...words.bind, from: "driver", resolved: "Another" } })).toBe(true);
    const drawn = { pixels: { kind: "file", path: "/drawn.png" }, natural: { w: 9, h: 6 } };
    const picture = (more) => ({ ...newPicture({ src: "/drawn.png", natural: drawn.natural }, {}, { id: "p" }), ...drawn, ...more });
    const logo = picture({ source: { kind: "brand-logo", logoRef: { key: "canon", variant: "wordmark" }, bind: "driver" } });
    expect(says(logo, { source: { ...logo.source, logoRef: { key: "canon", variant: "symbol" } } })).toBe(false);
    expect(says(logo, { source: drawn.pixels })).toBe(false);
    expect(says(logo, { tint: { color: "#ffffff" } })).toBe(false);
    expect(says(logo, { tint: { color: null } })).toBe(true);
    // In the colour the user chose, it is over the mark's own.
    const white = { color: "#ffffff" };
    expect(says({ ...logo, tint: white }, { tint: { ...white, own: true } })).toBe(false);
    const ink = picture({ source: { kind: "file", path: "/raw.png" }, tint: { fill: { mode: "solid", color: "#ffffff" } }, generation: { kind: "handwriting", rawPath: "/raw.png", text: "hello" } });
    expect(says(ink, { tint: structuredClone(ink.tint), generation: { ...ink.generation } })).toBe(true);
    expect(says(ink, { tint: { fill: { mode: "solid", color: "#000000" } } })).toBe(false);
    expect(says(ink, { generation: { ...ink.generation, text: "hullo" } })).toBe(false);
  });

  it("counts an added picture's crop, its LUT by the strength it has, and its corners, until each is taken back", () => {
    const edit = openBoard().attach(ownSticker({ y: 0.5 }));
    const before = outputOfDoc(edit);
    const cut = { ...DEFAULT_GEOMETRY, crop: { cx: 0.6, cy: 0.5, w: 0.5, h: 1 } };
    const grade = (strength) => (doc) => setPictureLut(doc, "cat", strength === null ? null : { id: "warm", name: "Warm", strength });
    const cropTo = (geometry) => (doc) => setPictureCrop(doc, "cat", geometry, { ctx: { ...boardLayoutOf(edit).contextOf(doc), env } });
    const outputs = [before];
    for (const change of [cropTo(cut), grade(0.5), grade(0.6), (doc) => setNodeFields(doc, "cat", { style: { radius: 20 } })]) {
      const output = outputOfDoc(edit.run(change));
      expect(outputs.filter((other) => sameOutput(output, other))).toEqual([]);
      outputs.push(output);
    }
    for (const change of [grade(0), (doc) => setNodeFields(doc, "cat", { style: { radius: 0 } }), cropTo(DEFAULT_GEOMETRY)]) edit.run(change);
    const [back] = outputOfDoc(edit).leaves;
    const [was] = before.leaves;
    expect({ ...back, x: 0, y: 0 }).toEqual({ ...was, x: 0, y: 0, scale: expect.closeTo(was.scale, 12) });
    expect([back.x, back.y]).toEqual([expect.closeTo(was.x, 12), expect.closeTo(was.y, 12)]);
  });

  // The file has the LUTs as they were: one replaced since is another picture to write over it with.
  it("counts which version of their LUT's file the added pictures are graded by, while they are, and the photo's", () => {
    const edit = openBoard().attach(ownSticker({ y: 0.5 }));
    edit.run((doc) => setPictureLut(doc, "cat", { id: "warm", name: "Warm", strength: 0.5 }));
    const board = boardLayoutOf(edit);
    const by = (versions) => outputOfDoc(edit, board, { versionOf: (id) => versions[id] ?? null });
    const is = (a, b) => sameOutput(by(a), by(b));
    expect(is({ warm: "1", cold: "1" }, { warm: "1", cold: "2" })).toBe(true);
    expect(is({ warm: "1" }, { warm: "2" })).toBe(false);
    edit.run((doc) => setLut(doc, { id: "cold", name: "Cold", strength: 1 }));
    expect(is({ warm: "1", cold: "1" }, { warm: "1", cold: "2" })).toBe(false);
    expect(is({ warm: "1", cold: "1" }, { warm: "1", cold: "1" })).toBe(true);
    edit.run((doc) => setPictureLut(doc, "cat", { id: "warm", name: "Warm", strength: 0 }));
    expect(is({ warm: "1" }, { warm: "2" })).toBe(true);
  });

  // As the saves before had it: a depth of 1 is what a text without one has, and a wash's own;
  // a number that is not said is not one that is 0.
  it("tells a depth and a number that are said from those that are not, as each kind has them", () => {
    const put = (node) => (node.type === "shape" ? node : anchoredAt(node, { u: 0.5, v: 0.5 }));
    const outputWith = (node) => outputOfDoc(openBoard().run((doc) => attachNode(doc, put(node))));
    const says = (node, patch) => sameOutput(outputWith(node), outputWith({ ...node, ...patch }));
    const atFront = { occlusion: { mask: DEPTH_MASK_ID, invert: false, z: 1 } };
    const words = newText({ text: "EOS R5" }, { id: "a" });
    expect(says(words, atFront)).toBe(true);
    expect(says(words, { occlusion: { ...atFront.occlusion, z: 0.9 } })).toBe(false);
    expect(says(newWash({ mode: "solid", color: "#000000" }, { id: "w" }), atFront)).toBe(false);
    const { shadowX: _x, ...plain } = { ...words, shadowX: 0 };
    expect(says(plain, { shadowX: 0 })).toBe(false);
  });

  it("counts how deep in the photo something is, and the depth map and its softness for what is behind the subject", () => {
    const depthField = field();
    const at = (z, more) => {
      const edit = openBoard().attach(ownText({ id: "a", y: 0.5, depth: z }));
      return outputOf({ ...savedOf(edit, boardLayoutOf(edit)), depthField, ...more });
    };
    expect(at(0.4).leaves.map(({ z }) => z)).toEqual([0.4]);
    expect(sameOutput(at(0.4), at(0.4))).toBe(true);
    for (const z of [0, 0.5, 1]) expect(sameOutput(at(0.4), at(z)), `${z}`).toBe(false);
    for (const more of [{ depthFeather: 0.6 }, { depthField: field() }]) {
      expect([sameOutput(at(0.4), at(0.4, more)), sameOutput(at(1), at(1, more))]).toEqual([false, true]);
    }
  });

  // A leaf is where it is on the photo as it is turned: the crop counts by itself.
  it("has the same leaves under another crop, and others on a photo of another shape", () => {
    const edit = openBoard().attach(ownText({ id: "a", y: 0.5 })).attach({ ...newWash({ mode: "solid", color: "#000000" }, { id: "w" }) });
    const cropped = (by) => ({ ...photoOf(edit.doc).geometry, crop: { cx: 0.5, cy: 0.5, w: 0.5 * (1 - by), h: 0.5 } });
    const [before, near, far] = [0, 4e-6, 4e-2].map((by) => outputOfDoc(edit.geometry(cropped(by))));
    expect([sameOutput(near, before), sameOutput(far, before)]).toEqual([true, false]);
    expect(sameOutput({ ...far, crop: before.crop }, before)).toBe(true);
    // Straightened, the photo is turned about the middle of its crop.
    const [left, right] = [0.45, 0.55].map((cx) => outputOfDoc(edit.geometry({ ...cropped(0), angle: 10, crop: { cx, cy: 0.5, w: 0.4, h: 0.4 } })));
    expect(sameOutput({ ...right, crop: left.crop }, left)).toBe(false);
    edit.geometry({ ...cropped(0), angle: 0 });
    edit.geometry({ ...photoOf(edit.doc).geometry, orient: { q: 1, flop: false } });
    // Another rendition is as wide and higher, or as high and narrower.
    const [wide, higher, narrower] = [s1, { w: 6000, h: 5000 }, { w: 4000, h: 5000 }].map((size) => (
      outputOfDoc(edit, createBoardLayout({ s1: size, blobs: edit.blobs, env: () => env })).leaves[0].fontSize
    ));
    expect([higher / wide, narrower / wide]).toEqual([4 / 5, (4 / 5) * (4 / 6)].map((ratio) => expect.closeTo(ratio, 9)));
  });

  // Pinned by its left edge, it goes on to the right for as far as its words are wide.
  it("is another once a font has come that a text on the artboard is wider in, the document and the artboard's size as they were", () => {
    const edit = openBoard().margins({ bottom: 0.3 }).add(ownText({ x: 0.1 }));
    const board = boardLayoutOf(edit);
    const before = outputOfDoc(edit, board);
    const { size } = board.layoutOf(edit.doc);
    const { measure } = env;
    env = { ...env, version: 2, measure: (...words) => 2 * measure(...words) };
    const wider = outputOfDoc(edit, board);
    expect(board.layoutOf(edit.doc).size).toEqual(size);
    expect(wider.leaves[0].x).toBeGreaterThan(before.leaves[0].x + 0.01);
    expect(sameOutput(wider, before)).toBe(false);
  });

  // On the photo `a`, `b` and in a group in theirs `c`; in the margin `d`, and `off` wholly off it.
  describe("with groups", () => {
    const flat = () => openBoard().margins({ bottom: 0.3 })
      .attach(ownText({ id: "a", x: 0.2, y: 0.5 })).attach(ownText({ id: "b", x: 0.5, y: 0.5 })).attach(ownText({ id: "c", x: 0.8, y: 0.5 }))
      .add(ownText({ id: "d" }), ownText({ id: "off", y: 3 }));
    const grouped = (g, h) => (doc) => gathered(gathered(doc, ["c"], createGroup({ id: "h", ...h })), ["a", "b", "h"], createGroup({ id: "g", ...g }));
    const grouping = (edit, isAgain) => outputOf(savedOf(edit, boardLayoutOf(edit), { isAgain }));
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
    const board = boardLayoutOf(edit);
    const exportScale = savedScaleOf(edit.doc, board.layoutOf(edit.doc), s1);
    return outputOf({ ...savedOf(edit, board), exportScale });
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
    const board = boardLayoutOf(edit);
    const before = outputOfDoc(edit, board);
    const doc = edit.doc;
    env = { ...env, version: 2, logoImage: (need) => ({ ...logoOfNeed(need), src: "data:another" }) };
    expect(edit.doc).toBe(doc);
    expect(sameOutput(outputOfDoc(edit, board), before)).toBe(false);
    expect(sameOutput(outputOfDoc(edit, board), outputOfDoc(edit, board))).toBe(true);
  });
});
