// What the panels show of a layer, their numbers, as the display conversion gives them
// (EditorOverlay's displayLayers: doc/shownBasis.js over the history's v1 layers), for a
// few edits: a text and a glowing sticker attached to a photo that is cropped, turned and
// in margins, and a text of the user's on its artboard; a template's elements (bar-id) and
// a text on a photo that is straightened and cropped.
//
// inspected.reference.json is what the conversion gave on 66589397 (U2's C0: imageMath's,
// on a preview of the photo's own pixels), kept as numbers. Where the panels come to read a
// layer of the document instead (U2's C7, review F13), they are held to it field by field,
// and so is the conversion read of the document instead of the preview (R4's C2,
// docs/edit-document.md, section 11). It is not written again to make a test pass.
//
// inspectedOf (inspected.js) is what the inspector reads: of each layer the reference's
// numbers, and of one the user hid the same, as it would be shown.

import { describe, expect, it } from "vitest";
import { photoOf } from "../doc/commands";
import { componentFromBuiltin } from "../doc/components";
import { createEditHistory } from "../doc/editHistory";
import { setShown } from "../doc/layerCommands";
import { shownBasisOf } from "../doc/shownBasis";
import { EXIF, envOf } from "../doc/testing/todaysFrame";
import { BASE_STATE } from "../state/editorStateModel";
import { createDefaultLayer, createStickerLayer } from "../textState";
import { inspectedOf } from "./inspected";
import RECORDED from "./inspected.reference.json";

// What a text has had since the reference was kept, no number of the conversion's: whether
// its fill is on (textState's fillEnabled).
const SINCE = { fillEnabled: true };
const REFERENCE = Object.fromEntries(Object.entries(RECORDED).map(([name, layers]) => [
  name,
  Object.fromEntries(Object.entries(layers).map(([id, layer]) => [id, layer.type === "text" ? { ...layer, ...SINCE } : layer])),
]));

const S1 = { w: 6000, h: 4000 };

// A photo opened in the editor's history, as EditorOverlay opens one.
function opened(exif = EXIF["Canon R5"]) {
  let view = { zoom: 1 };
  const env = { ...envOf(exif), version: 1 };
  const history = createEditHistory({ get: () => view, set: (next) => { view = next; } }, { env: () => env });
  history.setPhoto({ s1: S1, source: { assetId: 1, path: "/photo.jpg" } });
  history.setBaseline(BASE_STATE);
  history.record(BASE_STATE);
  return history;
}

// The edits, by name: their histories.
const CORPUS = {
  turned() {
    const history = opened();
    history.record({
      ...BASE_STATE,
      quarterTurns: 1,
      crop: { cx: 0.45, cy: 0.55, w: 0.7, h: 0.6 },
      canvas: { ...BASE_STATE.canvas, pad: { top: 0.04, right: 0.08, bottom: 0.2, left: 0.06 } },
    });
    const words = createDefaultLayer({
      id: "words", text: "On the photo", x: 0.4, y: 0.3, fontSize: 36, strokeEnabled: true, strokeWidth: 3,
      shadow: true, shadowX: 4, shadowY: 6, shadowBlur: 8, glow: true, glowBlur: 12,
    });
    const cat = createStickerLayer(
      { stickerPath: "data:cat", naturalWidth: 900, naturalHeight: 300, sourceLabel: "Cat" },
      { id: "cat", x: 0.6, y: 0.7, scale: 0.15, glow: true, glowBlur: 14, glowColor: "#ffcc00" },
    );
    history.commitLayers([...history.layers, words, cat]);
    // In the bottom margin.
    const mine = createDefaultLayer({ id: "mine", text: "Mine", x: 0.5, y: 0.886, fontSize: 20, fillColor: "#1a1a1a" });
    history.commitLayers([...history.layers, mine], { onBoard: ["mine"] });
    return history;
  },
  "bar-id"() {
    const history = opened();
    history.record({ ...BASE_STATE, freeAngle: 4, crop: { cx: 0.5, cy: 0.5, w: 0.8, h: 0.9 } });
    history.applyTemplate(componentFromBuiltin({ id: "bar-id" }), { exif: EXIF["Canon R5"] });
    history.commitLayers([...history.layers, createDefaultLayer({ id: "note", text: "Note", x: 0.3, y: 0.4, fontSize: 28, glow: true, glowBlur: 10 })]);
    return history;
  },
};

// v1 layers in the basis the panels show (the cropped photo with its margins), as
// EditorOverlay derives them, by id.
function shownIn(history, doc, layers) {
  const { toDisplay } = shownBasisOf({ geometry: photoOf(doc).geometry, s1: history.live.transition.s1, layout: history.layoutOf(doc) });
  return Object.fromEntries(toDisplay(layers).map((layer) => [layer.id, JSON.parse(JSON.stringify(layer))]));
}

/** Today's numbers of every layer of an edit, by id. */
const shownToday = (history) => shownIn(history, history.live.doc, history.layers);

/** What the inspector shows of these layers of `doc`, by id: each read by inspectedOf. */
const inspected = (history, doc, ids) => shownIn(history, doc, ids.map((id) => inspectedOf(doc, id, history.live.transition)));

// Every way two layers' fields differ, as "path: actual, not expected". A number is the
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

describe("what the panels show of a layer, as the display conversion gives it today", () => {
  it("has the edits the reference has, each with the layers it has", () => {
    expect(Object.keys(CORPUS)).toEqual(Object.keys(REFERENCE));
    for (const [name, make] of Object.entries(CORPUS)) expect(Object.keys(shownToday(make())), name).toEqual(Object.keys(REFERENCE[name]));
  });

  it.each(Object.keys(CORPUS))("%s: every field of every layer is the reference's", (name) => {
    expect(differences(shownToday(CORPUS[name]()), REFERENCE[name])).toEqual([]);
  });
});

describe("what the inspector shows of a layer, read of the document (inspectedOf)", () => {
  it.each(Object.keys(CORPUS))("%s: every field of every layer is the reference's", (name) => {
    const history = CORPUS[name]();
    expect(differences(inspected(history, history.live.doc, Object.keys(REFERENCE[name])), REFERENCE[name])).toEqual([]);
  });

  it.each(Object.keys(CORPUS))("%s: of each layer hidden, which today's tools do not read, is the reference's still", (name) => {
    const history = CORPUS[name]();
    for (const id of Object.keys(REFERENCE[name])) {
      const hidden = setShown(history.live.doc, [id], false);
      expect(history.live.transition.layers(hidden).some((layer) => layer.id === id), id).toBe(false);
      expect(differences(inspected(history, hidden, [id]), { [id]: REFERENCE[name][id] }), id).toEqual([]);
    }
  });

  it("is none of the photo, the artboard, the template's instance or what names nothing", () => {
    const history = CORPUS["bar-id"]();
    const { doc, transition } = history.live;
    const board = doc.artboards[0];
    const instance = board.children.find(({ type }) => type === "instance").id;
    for (const id of [board.driver, board.id, instance, "nothing", "frame/nothing"]) expect(inspectedOf(doc, id, transition), id).toBeNull();
  });
});
