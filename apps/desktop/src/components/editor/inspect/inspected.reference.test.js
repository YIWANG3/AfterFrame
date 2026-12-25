// What the panels show of a layer, their numbers, for a few edits: a text and a glowing sticker
// attached to a photo that is cropped, turned and in margins, and a text of the user's on its
// artboard; a template's elements (bar-id) and a text on a photo that is straightened and
// cropped.
//
// inspected.reference.json is what the way from the stored numbers to the panels' gave on
// 66589397 (U2's C0: imageMath's, on a preview of the photo's own pixels), kept as numbers, in
// the names layers had then. A node as a panel shows it (doc/seenNodes.js shownNode) is held to
// it field by field, and one the user hid too, as it would be shown; and so is what the canvas
// shows (EditorOverlay's displayLayers: doc/shownBasis.js) for as long as it is of such layers.
// It is not written again to make a test pass.

import { describe, expect, it } from "vitest";
import { photoOf } from "../doc/commands";
import { componentFromBuiltin } from "../doc/components";
import { setShown } from "../doc/layerCommands";
import { newText, placeOfAnchor } from "../doc/newNodes";
import { drawnPath, logoRefOfPicture } from "../doc/pictures";
import { seenLeaves, shownNode } from "../doc/seenNodes";
import { shownBasisOf } from "../doc/shownBasis";
import { boardPoint, having, onOutput, opened } from "../doc/testing/edit";
import { attach, pictureOf, place } from "../doc/testing/overPhoto";
import { EXIF } from "../doc/testing/todaysFrame";
import RECORDED from "./inspected.reference.json";

// What a text has had since the reference was kept, no number of the conversion's: whether
// its fill is on (textState's fillEnabled).
const SINCE = { fillEnabled: true };
const REFERENCE = Object.fromEntries(Object.entries(RECORDED).map(([name, layers]) => [
  name,
  Object.fromEntries(Object.entries(layers).map(([id, layer]) => [id, layer.type === "text" ? { ...layer, ...SINCE } : layer])),
]));

// The edits, by name: their histories.
const CORPUS = {
  turned() {
    const history = opened();
    history.record(having({
      geometry: { orient: { q: 1, flop: false }, crop: { cx: 0.45, cy: 0.55, w: 0.7, h: 0.6 } },
      pad: { top: 0.04, right: 0.08, bottom: 0.2, left: 0.06 },
    }));
    const words = newText({
      text: "On the photo", fontSize: 36, strokeEnabled: true, strokeWidth: 3,
      shadow: true, shadowX: 4, shadowY: 6, shadowBlur: 8, glow: true, glowBlur: 12,
    }, { id: "words" });
    const cat = pictureOf({ src: "data:cat", natural: { w: 900, h: 300 }, name: "Cat" }, { scale: 0.15, glow: true, glowBlur: 14, glowColor: "#ffcc00" }, { id: "cat" });
    attach(history, { node: words, at: { x: 0.4, y: 0.3 } }, { node: cat, at: { x: 0.6, y: 0.7 } });
    // In the bottom margin.
    place(history, { node: newText({ text: "Mine", fontSize: 20, fillColor: "#1a1a1a" }, { id: "mine" }), at: { x: 0.5, y: 0.886 } });
    return history;
  },
  "bar-id"() {
    const history = opened();
    history.record(having({ geometry: { angle: 4, crop: { cx: 0.5, cy: 0.5, w: 0.8, h: 0.9 } } }));
    history.applyTemplate(componentFromBuiltin({ id: "bar-id" }), { exif: EXIF["Canon R5"] });
    attach(history, { node: newText({ text: "Note", fontSize: 28, glow: true, glowBlur: 10 }, { id: "note" }), at: { x: 0.3, y: 0.4 } });
    return history;
  },
};

/** What the canvas shows, by id: the history's layers on the output (EditorOverlay). */
function onCanvas(history) {
  const { doc, transition } = history.live;
  const { toDisplay } = shownBasisOf({ geometry: photoOf(doc).geometry, s1: transition.s1, layout: history.layoutOf(doc) });
  return Object.fromEntries(toDisplay(history.layers).map((layer) => [layer.id, JSON.parse(JSON.stringify(layer))]));
}

// What a node has that no panel says a number of, and the reference has none of.
const UNSAID = [
  "side", "element", "visible", "locked", "blend", "autoColor", "geometry", "fit", "process", "sourceVersions", "adjustments", "masks", "style", "children",
];
const without = (fields, node) => Object.fromEntries(Object.entries(node).filter(([field]) => !fields.includes(field)));

// A node a panel shows, by the reference's names, with where it is on the output.
function named({ anchor, place: _place, occlusion, ...node }, history, doc) {
  const [x, y] = anchor ? boardPoint(history, placeOfAnchor(anchor, history.contextOf(doc).frames)) : Object.values(onOutput(history, node.id, doc));
  const { name, ...rest } = { ...without(UNSAID, node), x, y, zPosition: occlusion?.z ?? 1 };
  if (node.type === "text") {
    const { bind, ...text } = rest;
    expect(name).toBeNull();
    if (!bind) return text;
    const { from: _from, resolved: _resolved, ...tokenSource } = bind;
    return { ...text, tokenSource };
  }
  const { width: scale, natural, src, source: _source, tint: _tint, pixels: _pixels, ...picture } = rest;
  const logoRef = logoRefOfPicture(node);
  return {
    ...picture, type: "sticker", sourceLabel: name, scale, naturalWidth: natural.w, naturalHeight: natural.h,
    stickerPath: src ?? drawnPath(node, history.contextOf(doc).blobs), ...(logoRef ? { logoRef } : null),
  };
}

/** What the inspector shows of these of `doc`, by id. */
const inspected = (history, doc, ids) => Object.fromEntries(ids.map((id) => [
  id, JSON.parse(JSON.stringify(named(shownNode(doc, id, history.contextOf(doc)), history, doc))),
]));

// Every way the fields of two differ, as "path: actual, not expected". A number is the
// same to nine digits: what one machine's last bit is is not the point.
function differences(actual, expected, path = "") {
  if (typeof actual === "number" && typeof expected === "number") {
    return Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected)) ? [] : [`${path}: ${actual}, not ${expected}`];
  }
  if (actual && expected && typeof actual === "object" && typeof expected === "object") {
    return [...new Set([...Object.keys(actual), ...Object.keys(expected)])]
      .flatMap((key) => differences(actual[key], expected[key], path ? `${path}.${key}` : key));
  }
  return Object.is(actual, expected) ? [] : [`${path}: ${JSON.stringify(actual)}, not ${JSON.stringify(expected)}`];
}

describe("what the canvas shows of a layer", () => {
  it("has the edits the reference has, each with the layers it has", () => {
    expect(Object.keys(CORPUS)).toEqual(Object.keys(REFERENCE));
    for (const [name, make] of Object.entries(CORPUS)) expect(Object.keys(onCanvas(make())), name).toEqual(Object.keys(REFERENCE[name]));
  });

  it.each(Object.keys(CORPUS))("%s: every field of every layer is the reference's", (name) => {
    expect(differences(onCanvas(CORPUS[name]()), REFERENCE[name])).toEqual([]);
  });
});

describe("what the inspector shows of a layer (shownNode)", () => {
  it.each(Object.keys(CORPUS))("%s: every field of every layer is the reference's", (name) => {
    const history = CORPUS[name]();
    expect(differences(inspected(history, history.live.doc, Object.keys(REFERENCE[name])), REFERENCE[name])).toEqual([]);
  });

  it.each(Object.keys(CORPUS))("%s: of each layer hidden, which the canvas has none of, is the reference's still", (name) => {
    const history = CORPUS[name]();
    for (const id of Object.keys(REFERENCE[name])) {
      const hidden = setShown(history.live.doc, [id], false);
      expect(seenLeaves(hidden, history.layoutOf(hidden)).some((node) => node.id === id), id).toBe(false);
      expect(differences(inspected(history, hidden, [id]), { [id]: REFERENCE[name][id] }), id).toEqual([]);
    }
  });

  it("is none of the photo, the artboard, the template's instance or what names nothing", () => {
    const history = CORPUS["bar-id"]();
    const { doc } = history.live;
    const board = doc.artboards[0];
    const instance = board.children.find(({ type }) => type === "instance").id;
    for (const id of [board.driver, board.id, instance, "nothing", "frame/nothing"]) expect(shownNode(doc, id, history.contextOf(doc)), id).toBeNull();
  });
});
