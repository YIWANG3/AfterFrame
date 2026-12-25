// The photo saved with what is on it as a new version of itself (flattened.js): the edit the
// file is saved of, and the edit as it goes on over it. Over every document of the corpus the
// two are planned to be what the one was; then what is taken into the file and what is not, and
// the step it is in the history. Pixels: render/saveSources.test.js.

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createGroup, deepFreeze, validateDoc } from "../../../../shared/editDocument.mjs";
import { makeFrames } from "../../../../shared/editGeometry.mjs";
import { checkStoredDoc, storedDoc } from "../../../../shared/editRecipe.mjs";
import { drawablesOf } from "../render/drawables";
import { imageOf, planDocument } from "../render/renderPlan";
import { corpusEnv, corpusGroups, marginGroups } from "../render/testing/saveCorpus";
import { createDefaultLayer, createOverlayLayer, createStickerLayer } from "../textState";
import { boardOf, patchBoard, patchFeather, patchPhoto, photoOf, setOcclusion } from "./commands";
import { componentFromBuiltin } from "./components";
import { createEditHistory } from "./editHistory";
import { flattenedPart, onFlattened, whyNoVersion } from "./flattened";
import { frameOf } from "./frameCommands";
import { setShown } from "./layerCommands";
import { attachedFromLegacy } from "./legacyLayers";
import { gathered, leavesOf, withChildren } from "./nodeTree";
import { ORIGINAL, sourceIdOf, sourceRowsOf, switchSource, takeSource } from "./photoSources";
import { initialSlices, resolveSlices, setSliceCount, setSliceRegion } from "./slices";
import { EXIF, envOf, stubbedDocument } from "./testing/todaysFrame";
import { BASE_STATE, adjustmentsFromLegacy } from "./testing/v1Edit";
import { createTransition } from "./transition";

beforeAll(() => vi.stubGlobal("document", stubbedDocument()));
afterAll(() => vi.unstubAllGlobals());

const AT = "2026-12-23T09:00:00.000Z";
const FILE = { assetId: 7, path: "/photos/photo_edited.jpg" };
// How far off something is under a camera, in px of a file of some thousands (below).
const CAMERA_SLACK = 4;
const exifOfBoth = (env) => ({ ...env, exif: { ...env.exif, s2: env.exif.s1 } });

// ── Every document of the corpus ─────────────────────────────────────────────

const planned = (doc, layout, s1, { blobs, env }) => planDocument(doc, layout, { kind: "export", native: true }, {
  sources: { [sourceIdOf(doc)]: { ...s1, downsampled: false } }, blobs, measure: env.measure, pictureSize: env.pictureSize,
});
const idsOf = (items) => items.map(({ id }) => id);
const othersOf = (doc) => boardOf(doc).children.filter((node) => node !== photoOf(doc));

// What is drawn over the photo: where its middle is, how large and which way up, in px.
const placesOf = (plan, blobs) => new Map(drawablesOf(plan, { blobs }).map(({ id, layer }) => {
  const { x, y, width: w } = layer.overlayRect ?? { ...layer, width: layer.scale ?? layer.fontSize / 1920 };
  return [id, [x * plan.size.w, y * plan.size.h, w * plan.size.w, layer.rotation ?? 0]];
}));

// The edit as it is, or with a crop, a LUT and three layers on the photo besides: a wash and
// words that are within it, and words that hang over its right edge.
const CROP = { orient: { q: 1, flop: false }, angle: 6, crop: { cx: 0.5, cy: 0.45, w: 0.55, h: 0.6 } };
function dressed(entry, transition) {
  const doc = transition.writeGeometry(entry.doc, { ...photoOf(entry.doc).geometry, aspect: "free", customAspect: null, ...CROP });
  const frames = makeFrames(photoOf(doc).geometry, { s1: entry.s1 });
  const own = [
    createOverlayLayer({ id: "own-wash", opacity: 40 }), createDefaultLayer({ id: "own-in", text: "In", x: 0.45, y: 0.4, fontSize: 40 }),
    createDefaultLayer({ id: "own-over", text: "Over the edge", x: 0.76, y: 0.5, fontSize: 40 }),
  ].map((layer) => attachedFromLegacy(layer, frames));
  return patchPhoto(withChildren(doc, photoOf(doc).id, [...photoOf(doc).children, ...own]), {
    adjustments: adjustmentsFromLegacy({ id: "lut-1", name: "Film", strength: 0.8 }),
  });
}

function flattenedEntry(entry, dress) {
  const { blobs, s1, exif } = entry;
  const env = exifOfBoth(corpusEnv(exif));
  const at = (shape) => createTransition({ s1: shape, blobs, env: () => env });
  const before = at(s1);
  const doc = deepFreeze(dress(entry, before));
  const part = flattenedPart(doc, before.contextOf);
  if (!part) return null;
  const whole = planned(doc, before.layoutOf(doc), s1, { blobs, env });
  const file = planned(part.doc, part.layout, s1, { blobs, env });
  const s2 = file.size;
  const next = before.writeSource(doc, (from) => onFlattened(from, { sid: "s2", source: { ...FILE, s1Aspect: s2.w / s2.h }, at: AT, ...part }, before.contextOf), doc);
  return { doc, part, blobs, whole, file, next, after: planned(next, at({ w: s2.w / s2.h, h: 1 }).layoutOf(next), s2, { blobs, env }) };
}

const groups = Object.entries({ ...corpusGroups(), ...marginGroups() });
describe.each([
  ["as it is", (entry) => entry.doc, { least: 200, stay: 2 }],
  ["cropped, graded and with layers", dressed, { least: 380, stay: 200 }],
])("a document of the corpus, %s, flattened", (_, dress, { least, stay }) => {
  let [flat, stayed] = [0, 0];

  it.each(groups)("%s: the file has the photo's part of the edit, and the edit is what it was over it", (_group, make) => {
    for (const entry of make()) {
      const at = entry.name;
      const made = flattenedEntry(entry, dress);
      if (!made) continue;
      flat += 1;
      const { doc, part, blobs, whole, file, next, after } = made;
      expect([validateDoc(part.doc), validateDoc(next)], at).toEqual([[], []]);

      // The file: as large as the photo is cut (a camera shows it smaller), no background, and
      // on it what was attached to the photo, but for what stays.
      const [was, inFile, is] = [whole, file, after].map(imageOf);
      const live = new Set(idsOf(leavesOf(photoOf(doc).children.filter(({ id }) => part.live.includes(id)))));
      const attached = idsOf(was.children.filter(({ from }) => from === "attached"));
      const hasCamera = !!whole.layout.camera;
      if (!hasCamera) expect(file.size, at).toEqual({ w: was.place.w, h: was.place.h });
      expect([file.fill.drawn, inFile.style, file.ops.length], at).toEqual([false, null, 1]);
      expect(idsOf(inFile.children), at).toEqual(attached.filter((id) => !live.has(id)));

      // The edit after: the photo in its place, and over it what is not in the file, where it
      // was, to a pixel. Of a camera's screen a few: the photo's sides are whole pixels now, and
      // the camera is as large as the photo is long.
      const slack = hasCamera ? CAMERA_SLACK : 1;
      const isNear = (a, b, by) => Math.abs(a - b) <= by;
      for (const side of ["w", "h"]) expect(isNear(after.size[side], whole.size[side], hasCamera ? 2 : 0), at).toBe(true);
      for (const side of ["x", "y", "w", "h"]) expect(isNear(is.place[side], was.place[side], hasCamera ? 2 : 0), at).toBe(true);
      expect([after.fill, is.style, is.adjust], at).toEqual([whole.fill, was.style, []]);
      const [then, now] = [placesOf(whole, blobs), placesOf(after, blobs)];
      expect([...now.keys()], at).toEqual([...then.keys()].filter((id) => !idsOf(inFile.children).includes(id)));
      for (const [id, place] of now) expect(place.map((value, i) => isNear(value, then.get(id)[i], slack)), `${at} ${id}`).toEqual([true, true, true, true]);
      stayed += live.size;

      // And the nodes that are not on the photo are the very same.
      const others = othersOf(next);
      expect(othersOf(doc).map((node, i) => node === others[i]), at).toEqual(others.map(() => true));
    }
  });

  it("is most of them, with something left on the photo in some", () => {
    expect([flat, stayed]).toEqual([expect.toSatisfy((n) => n >= least), expect.toSatisfy((n) => n >= stay)]);
  });
});

// ── One photo's edit, by the history ─────────────────────────────────────────

const S1 = { w: 6000, h: 4000 };
const ENV = exifOfBoth({ ...envOf(EXIF["Canon R5"]), version: 1 });
const PAD = { top: 0.1, right: 0.1, bottom: 0.3, left: 0.1 };
const LUT = { id: "lut-1", name: "Film", strength: 0.8 };
const text = (id, more) => createDefaultLayer({ id, text: id, x: 0.5, y: 0.5, fontSize: 40, ...more });

function opened({ state, layers = [], slices = null } = {}) {
  const h = createEditHistory({ get: () => ({ zoom: 1 }), set: () => {} }, { env: () => ENV });
  h.setPhoto({ s1: S1, source: { assetId: 1, path: "/photos/photo.jpg" }, slices: initialSlices(slices) });
  h.setBaseline(BASE_STATE);
  h.record(BASE_STATE);
  if (state) h.record({ ...BASE_STATE, ...state, canvas: { ...BASE_STATE.canvas, ...state.canvas } });
  if (layers.length) h.commitLayers(layers);
  return h;
}
const partOf = (h, doc = h.live.doc) => flattenedPart(doc, h.contextOf);
// The file is there, `w` × `h` px, and the photo is drawn from it.
function flatten(h, { w, h: height } = S1, part = partOf(h)) {
  const sid = h.newSid();
  h.changeSource((doc) => onFlattened(doc, { sid, source: { ...FILE, s1Aspect: w / height }, at: AT, ...part }, h.contextOf));
  return sid;
}
const inFile = (part) => idsOf(photoOf(part.doc).children);

describe("what a new version is made of", () => {
  it("is nothing where the photo is as its file is and nothing shown is on it, whatever the frame", () => {
    expect(partOf(opened())).toBe(null);
    const framed = opened({ state: { canvas: { pad: PAD } } });
    framed.applyTemplate(componentFromBuiltin({ id: "bar-id" }));
    expect(partOf(framed)).toBe(null);
    expect(partOf(opened({ state: { lut: { ...LUT, strength: 0 } } }))).toBe(null);
    const hidden = opened({ layers: [text("a")] });
    hidden.command((doc) => setShown(doc, ["a"], false));
    expect(partOf(hidden)).toBe(null);
    // All there is on it reaches past it, and would stay.
    expect(partOf(opened({ state: { canvas: { pad: PAD } }, layers: [text("a", { y: 1 })] }))).toBe(null);
  });

  // What greys the button, which nothing is laid out for: what it lets through is told by the press.
  it("is known to be nothing without laying it out, but where all of it reaches past the photo", () => {
    const why = (edit, picture = {}) => whyNoVersion(opened(edit).live.doc, picture);
    expect(why()).toBe("nothing");
    expect(why({ state: { canvas: { pad: PAD } } })).toBe("nothing");
    expect(why({ state: { quarterTurns: 1 } })).toBe(null);
    expect(why({ layers: [text("a", { y: 1 })], state: { canvas: { pad: PAD } } })).toBe(null);
  });

  it("is not made of a photo too large to be drawn whole, but where it is only turned and cut, which is done to its file", () => {
    const why = (edit) => whyNoVersion(opened(edit).live.doc, { downsampled: true });
    const cut = { quarterTurns: 1, crop: { cx: 0.4, cy: 0.5, w: 0.5, h: 0.5 } };
    expect([why({ state: { lut: LUT } }), why({ layers: [text("a")] }), why({ state: { ...cut, lut: LUT } })]).toEqual(["tooLarge", "tooLarge", "tooLarge"]);
    expect([why({ state: cut }), why()]).toEqual([null, "nothing"]);
  });

  it.each([
    ["a crop", { crop: { cx: 0.4, cy: 0.5, w: 0.5, h: 0.5 } }], ["an angle", { freeAngle: 3 }], ["a turn", { quarterTurns: 1 }],
    ["a mirror", { flipX: true }], ["a LUT", { lut: LUT }],
  ])("is something with %s alone", (_, state) => {
    expect(partOf(opened({ state })).live).toEqual([]);
  });

  it("is all that is on the photo where there is nothing around it, what hangs over its edge too", () => {
    const part = partOf(opened({ layers: [text("a"), text("over", { y: 1 }), text("b")] }));
    expect([inFile(part), part.live]).toEqual([["a", "over", "b"], []]);
  });

  it("with margins is not what reaches onto them, nor what is over that: each stays as it was", () => {
    const h = opened({ state: { canvas: { pad: PAD } }, layers: [text("a"), text("over", { y: 1 }), text("b")] });
    const part = partOf(h);
    expect([inFile(part), part.live]).toEqual([["a"], ["over", "b"]]);
    const before = h.layers.filter(({ id }) => part.live.includes(id));
    flatten(h);
    expect(h.layers.map(({ id }) => id)).toEqual(["over", "b"]);
    h.layers.forEach((layer, i) => {
      for (const field of ["x", "y", "fontSize", "rotation"]) expect(layer[field], field).toBeCloseTo(before[i][field] ?? 0, 9);
    });
  });

  it("has a wash, which ends where the photo does", () => {
    const part = partOf(opened({ state: { canvas: { pad: PAD } }, layers: [createOverlayLayer({ id: "wash" }), text("over", { y: 1 })] }));
    expect([inFile(part), part.live]).toEqual([["wash"], ["over"]]);
  });

  it("goes by the words that are shown, of a text bound to the photo's data", () => {
    const at = { x: 0.95, text: "·" };
    const live = (more) => partOf(opened({ state: { lut: LUT, canvas: { pad: PAD } }, layers: [text("a", { ...at, ...more })] })).live;
    expect([live({}), live({ tokenSource: { content: "{camera_model}" } })]).toEqual([[], ["a"]]);
  });

  it("does not have what is drawn past the edge by its stroke, its background, its outline or its shadow alone", () => {
    const NEAR = { y: 0.05 }; // 0.05 of 4000 px: 200 px off the edge, its own half 63 px of that
    const past = (more) => partOf(opened({ state: { lut: LUT, canvas: { pad: PAD } }, layers: [text("a", { ...NEAR, ...more })] })).live;
    expect(past({})).toEqual([]);
    expect(past({ strokeEnabled: true, strokeWidth: 10 })).toEqual([]);
    expect(past({ strokeEnabled: true, strokeWidth: 60 })).toEqual(["a"]);
    expect(past({ bgMode: "solid", bgPadTop: 150 })).toEqual(["a"]);
    expect(past({ bgMode: "none", bgPadTop: 150 })).toEqual([]);
    expect(past({ shadow: true, shadowY: -60, shadowBlur: 1 })).toEqual(["a"]);
    // A background's corner, turned, is further out than its side.
    expect(past({ y: 0.056, text: "O", bgMode: "solid", bgPadTop: 100, bgPadLeft: 100 })).toEqual([]);
    expect(past({ y: 0.056, text: "O", bgMode: "solid", bgPadTop: 100, bgPadLeft: 100, rotation: 45 })).toEqual(["a"]);
    const sticker = (outlineWidth) => createStickerLayer(
      { stickerPath: "/s.png", naturalWidth: 100, naturalHeight: 100 }, { id: "a", x: 0.5, y: 0.1, scale: 0.1, outlineWidth },
    );
    const outlined = (width) => partOf(opened({ state: { lut: LUT, canvas: { pad: PAD } }, layers: [sticker(width)] })).live;
    expect([outlined(5), outlined(40)]).toEqual([[], ["a"]]);
  });

  // A thing's reach past its box is added up in 1/1920 of the photo's width as it is turned, a
  // blur's to a whole one. Of a photo turned a quarter the sizes are stored against its other
  // side: one taken for the other, or rounded there, is further off than the half that is told
  // apart here.
  const HALF = 96; // of a sticker a tenth of the photo wide, and as high
  const square = (more) => createStickerLayer({ stickerPath: "/s.png", naturalWidth: 100, naturalHeight: 100 }, { id: "a", x: 0.5, scale: 0.1, ...more });
  const line = (more) => text("a", { text: "O", lineHeight: 1, ...more }); // 40 high
  describe.each([["upright", 0], ["turned a quarter", 1]])("of a photo %s", (_, quarterTurns) => {
    const aspect = quarterTurns ? S1.h / S1.w : S1.w / S1.h;
    const stays = (layer) => partOf(opened({ state: { quarterTurns, lut: LUT, canvas: { pad: PAD } }, layers: [layer] })).live.length > 0;
    // With its middle so far under the photo's top edge.
    const staysAt = (from, layer) => stays({ ...layer, y: (from * aspect) / 1920 });

    it.each([
      ["a sticker", HALF, square()],
      ["a sticker by its outline", HALF + 76.8, square({ outlineWidth: 40 })], // px of its picture, which is drawn 192 wide
      ["a sticker by its soft shadow", HALF + 81, square({ shadow: true, shadowY: 0, shadowBlur: 20 })],
      ["a sticker by where its shadow falls", HALF + 107, square({ shadow: true, shadowY: 26, shadowBlur: 20 })],
      ["a sticker by its glow", HALF + 69, square({ glow: true, glowBlur: 12, glowIntensity: 2 })],
      ["a sticker by its glow about its outline", HALF + 69 + 76.8, square({ glow: true, glowBlur: 12, outlineWidth: 40 })],
      ["a text by its stroke", 20 + 30, line({ strokeEnabled: true, strokeWidth: 30 })],
      ["a text by its soft shadow, whose blur is half as wide", 20 + 41, line({ shadow: true, shadowY: 0, shadowBlur: 20 })],
      ["a text by its glow", 20 + 69, line({ glow: true, glowBlur: 12 })],
      ["a text by its background", 20 + 60, line({ bgMode: "solid", bgPadTop: 150 })],
    ])("%s", (_name, reach, layer) => {
      expect([staysAt(reach + 0.5, layer), staysAt(reach - 0.5, layer)]).toEqual([false, true]);
    });

    it("a wash never, wherever it paints", () => {
      expect(stays(createOverlayLayer({ id: "wash" }))).toBe(false);
      expect(stays(createOverlayLayer({ id: "wash", edge: "top", coverage: 0.3 }))).toBe(false);
    });
  });

  it("takes a group whole, or leaves it whole", () => {
    const h = opened({ state: { canvas: { pad: PAD } }, layers: [text("a"), text("b"), text("c"), text("over", { y: 1 })] });
    h.command((doc) => gathered(gathered(doc, ["a", "b"], createGroup({ id: "in" })), ["c", "over"], createGroup({ id: "out" })));
    const group = photoOf(h.live.doc).children[0];
    const part = partOf(h);
    expect([photoOf(part.doc).children, part.live]).toEqual([[group], ["out"]]);
    flatten(h);
    expect(photoOf(h.live.doc).children).toMatchObject([{ id: "out", children: [{ id: "c" }, { id: "over" }] }]);
  });

  // The file's own recipe has it, as does an undo.
  it("has what is hidden as hidden, wherever it is, and the edit after has it no more", () => {
    const h = opened({ state: { canvas: { pad: PAD } }, layers: [text("a"), text("off", { y: 1 }), text("over", { y: 1 }), text("top")] });
    h.command((doc) => setShown(doc, ["off", "top"], false));
    const part = partOf(h);
    expect(photoOf(part.doc).children.map(({ id, visible }) => [id, visible])).toEqual([["a", true], ["off", false], ["top", false]]);
    flatten(h);
    expect(idsOf(photoOf(h.live.doc).children)).toEqual(["over"]);
  });

  it("around a camera is what is on its screen", () => {
    const h = opened({ layers: [text("a"), text("over", { y: 1 })] });
    h.applyTemplate(componentFromBuiltin({ id: "camera-screen" }));
    expect(partOf(h).live).toEqual(["over"]);
  });

  it("has the depth where something of it is behind the subject, and leaves it where something that stays is", () => {
    const h = opened({ state: { canvas: { pad: PAD } }, layers: [text("a"), text("over", { y: 1 })] });
    const masks = (doc) => photoOf(doc).masks.map(({ id }) => id);
    h.command((doc) => setOcclusion(doc, "a", 0.4));
    expect(masks(partOf(h).doc)).toEqual(["depth"]);
    h.command((doc) => patchFeather(setOcclusion(setOcclusion(doc, "a", 1), "over", 0.4), 0.3));
    expect(masks(partOf(h).doc)).toEqual([]);
    flatten(h);
    expect([masks(h.live.doc), h.feather]).toEqual([["depth"], 0.3]);
    h.undo();
    h.command((doc) => setOcclusion(setOcclusion(doc, "a", 0.4), "over", 1));
    flatten(h);
    expect(masks(h.live.doc)).toEqual([]);
    // Hidden, it is behind it still, for when it is shown again.
    const off = opened({ layers: [text("a", { zPosition: 0.4 }), text("b")] });
    off.command((doc) => setShown(doc, ["a"], false));
    expect(masks(partOf(off).doc)).toEqual(["depth"]);
  });

  it("is an edit of the photo that a recipe can have: its pictures so far, and not the frame's corners", () => {
    const h = opened({ state: { crop: { cx: 0.5, cy: 0.5, w: 0.5, h: 0.5 }, canvas: { pad: PAD, photo: { radius: 30, shadow: 20 } } } });
    h.changeSource((doc) => takeSource(doc, { sid: h.newSid(), source: { assetId: 9, path: "/photos/repaint.png", s1Aspect: 1.5 }, via: "repaint", at: AT }));
    const { doc } = partOf(h);
    expect([photoOf(doc).style, idsOf(boardOf(doc).children)]).toEqual([null, [photoOf(doc).id]]);
    expect(sourceRowsOf(doc).map(({ via, inUse }) => [via, inUse])).toEqual([[null, false], ["repaint", true]]);
    const known = { version: null };
    const stored = storedDoc(doc, { sources: Object.fromEntries(Object.entries(doc.sources).map(([sid, source]) => [sid, { ...source, ...known, fingerprint: null }])) });
    expect(checkStoredDoc(JSON.parse(JSON.stringify(stored)))).toEqual(checkStoredDoc(stored));
  });
});

describe("the edit that goes on over a new version", () => {
  const framed = () => {
    const h = opened({ state: { crop: { cx: 0.4, cy: 0.5, w: 0.6, h: 0.5 }, lut: LUT }, layers: [text("a")] });
    h.applyTemplate(componentFromBuiltin({ id: "bar-id" }));
    return h;
  };

  it("is one step, on the file, with nothing of what is in it; undone and done again it is the very same", () => {
    const h = framed();
    const [before, { index }] = [h.live, h];
    const sid = flatten(h, { w: 3600, h: 2000 });
    const { doc } = h.live;
    expect([h.index, sourceIdOf(doc), photoOf(doc).children, h.state.lut]).toEqual([index + 1, sid, [], null]);
    expect(h.state).toMatchObject({ aspectKey: "free", crop: { cx: 0.5, cy: 0.5, w: 1, h: 1 }, quarterTurns: 0, freeAngle: 0 });
    expect(sourceRowsOf(doc)).toMatchObject([{ sid: ORIGINAL }, { sid, via: "flatten", number: 1, inUse: true, ...FILE }]);
    expect(photoOf(doc).source).not.toBe(photoOf(doc).sourceVersions[0].source);
    expect(h.problems).toEqual([]);
    h.undo();
    expect(h.live.doc).toBe(before.doc);
    h.redo();
    expect(h.live.doc).toBe(doc);
  });

  // The file is asked for, `meanwhile` is done, and it is there: whether the edit went on with it.
  function goesOn(h, meanwhile, size = S1) {
    const part = partOf(h);
    meanwhile(h);
    const { doc } = h.live;
    flatten(h, size, part);
    return h.live.doc !== doc;
  }
  const margins = (pad) => (h) => h.command((doc) => patchBoard(doc, { size: { ...boardOf(doc).size, pad } }));

  it("has what was done to the frame and the artboard since the file was asked for", () => {
    const h = framed();
    const fill = { kind: "solid", color: "#123456" };
    const style = { radius: 30, shadow: 20 };
    let frame;
    expect(goesOn(h, () => {
      h.command((doc) => patchPhoto(patchBoard(doc, { fill }), { style })); // the photo's corners are the frame's
      frame = frameOf(h.live.doc);
    }, { w: 3600, h: 2000 })).toBe(true);
    expect([boardOf(h.live.doc).fill, photoOf(h.live.doc).style]).toEqual([fill, style]);
    expect(frameOf(h.live.doc)).toBe(frame);
  });

  it("is not on it, and no step, where the photo or what is on it is another by then", () => {
    const changes = [
      (h) => h.commitLayers([...h.layers, text("b")]), (h) => h.command((doc) => setShown(doc, ["a"], false)),
      (h) => h.record({ ...h.state, lut: { ...LUT, strength: 0.5 } }), (h) => h.record({ ...h.state, flipX: true }),
      (h) => h.changeSource((doc) => takeSource(doc, { sid: h.newSid(), source: { assetId: 9, path: "/photos/repaint.png", s1Aspect: 1.5 }, via: "repaint", at: AT })),
    ];
    for (const change of changes) {
      const h = framed();
      let step;
      expect(goesOn(h, () => {
        change(h);
        step = h.index;
      })).toBe(false);
      expect(h.index).toBe(step);
    }
  });

  // The file ends where the photo does, and has none of what hangs over that.
  it("is not on it where there is room by then for what the file cut off, and is where there is no more", () => {
    const layers = [text("a"), text("over", { y: 1 })];
    expect(goesOn(opened({ layers }), margins(PAD))).toBe(false);
    expect(goesOn(opened({ layers: [text("a")] }), margins(PAD))).toBe(true);
    const h = opened({ layers, state: { canvas: { pad: PAD } } });
    expect(goesOn(h, margins(null))).toBe(true);
    expect(idsOf(photoOf(h.live.doc).children)).toEqual(["over"]);
  });

  it("goes back to the original as it is without the crop, the LUT and the layers, and the frame over it", () => {
    const h = framed();
    flatten(h, { w: 3600, h: 2000 });
    h.changeSource((doc) => switchSource(doc, ORIGINAL));
    expect([photoOf(h.live.doc).children, h.state.lut, h.state.crop]).toEqual([[], null, { cx: 0.5, cy: 0.5, w: 1, h: 1 }]);
    expect(frameOf(h.live.doc)).not.toBe(null);
  });

  it("can be made a version again, of that one", () => {
    const h = framed();
    flatten(h, { w: 3600, h: 2000 });
    expect(partOf(h)).toBe(null); // the photo is as its file is
    h.commitLayers([...h.layers, text("b")]);
    const part = partOf(h);
    expect([inFile(part), sourceIdOf(part.doc)]).toEqual([["b"], "s2"]);
    expect(flatten(h, { w: 3600, h: 2000 }, part)).toBe("s3");
    expect(sourceRowsOf(h.live.doc).map(({ sid, number }) => [sid, number])).toEqual([["s1", 1], ["s3", 2], ["s2", 1]]);
  });

  // A crop is told to be four panels wide with some slack, which a whole photo has not.
  it("has as many slices as it had, by a number only where it could have come to another", () => {
    const count = (h) => resolveSlices(h.live.doc, h.layoutOf(h.live.doc)).count;
    const slicesOf = (h) => boardOf(h.live.doc).slices;
    const pano = (width) => opened({ state: { crop: { cx: 0.5, cy: 0.5, w: 1, h: (S1.w / S1.h) / width } }, slices: { aspectKey: "3:4" } });
    for (const [width, kept] of [[2.99, 4], [3, 4], [2.98, null], [3.3, null], [3.7, null]]) {
      const h = pano(width);
      const was = count(h);
      const slices = slicesOf(h);
      flatten(h, { w: 6000, h: Math.round(6000 / width) + 1 });
      expect([count(h), slicesOf(h).count], String(width)).toEqual([was, kept]);
      if (kept === null) expect(slicesOf(h)).toBe(slices);
    }
    // One that was asked for, and a region the user dragged, are as they were. So is one that
    // was asked for while the file was written.
    const h = pano(2.99);
    h.command((doc) => setSliceRegion(setSliceCount(doc, 3, h.layoutOf(doc)), { x: 0.1, y: 0, w: 0.75, h: 1 }));
    const slices = slicesOf(h);
    flatten(h, { w: 6000, h: 2007 });
    expect(slicesOf(h)).toBe(slices);
    const asked = pano(2.99);
    expect(goesOn(asked, () => asked.command((doc) => setSliceCount(doc, 2, asked.layoutOf(doc))), { w: 6000, h: 2007 })).toBe(true);
    expect(count(asked)).toBe(2);
  });
});
