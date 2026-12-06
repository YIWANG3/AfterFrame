// What the panels show of a layer, their numbers, as today's display conversion gives them
// (EditorOverlay's displayLayers: layersToDisplay over the history's v1 layers), for a few
// edits: a text and a glowing sticker attached to a photo that is cropped, turned and in
// margins, and a text of the user's on its artboard; a template's elements (bar-id) and a
// text on a photo that is straightened and cropped.
//
// inspected.reference.json is what that gave on 66589397 (U2's C0), kept as numbers.
// Where the panels come to read a layer of the document instead (U2's C7, review F13),
// they are held to it field by field, and so is R4 when the display conversion goes
// (docs/edit-document.md, section 11). It is not written again to make a test pass.

import { describe, expect, it } from "vitest";
import { d4Dims, d4FromLegacy } from "../../../../shared/editGeometry.mjs";
import { componentFromBuiltin } from "../doc/components";
import { createEditHistory } from "../doc/editHistory";
import { EXIF, envOf } from "../doc/testing/todaysFrame";
import { getNormalizedCrop, layersToDisplay } from "../imageMath";
import { BASE_STATE } from "../state/editorStateModel";
import { createDefaultLayer, createStickerLayer } from "../textState";
import REFERENCE from "./inspected.reference.json";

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

/** Today's numbers of every layer of an edit, by id: the v1 layers in the basis the
 *  panels show (the cropped photo with its margins), as EditorOverlay derives them. */
function shownToday(history) {
  const state = history.state;
  const { w, h } = d4Dims(d4FromLegacy(state), S1.w, S1.h);
  const { pad } = history.layoutOf(history.live.doc);
  const shown = layersToDisplay(history.layers, { width: w, height: h }, getNormalizedCrop(state), pad);
  return Object.fromEntries(shown.map((layer) => [layer.id, JSON.parse(JSON.stringify(layer))]));
}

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
