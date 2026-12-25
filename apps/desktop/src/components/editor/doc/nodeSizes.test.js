// The units of a node's sizes: as they are stored, and as they are shown.

import { describe, expect, it } from "vitest";
import { LAYER_SIZE_FIELDS } from "../../../../shared/editDocument.mjs";
import { makeFrames } from "../../../../shared/editGeometry.mjs";
import { scaledSizes } from "../layerSizeFields";
import { attachedFromLegacy, legacyFromNode, placedFromLegacy } from "./legacyLayers";
import { sizeWays, sizesOnTarget } from "./nodeSizes";
import { shownBasisOf } from "./shownBasis";
import { geometry, margins, opened } from "./testing/edit";

// 6000 × 4000. A size on the photo is 1/1920 of its 6000 px; one on the artboard is 1/1920 of
// the short edge of what the crop keeps; one that is shown is 1/1920 of the output's width.
const waysOf = (h) => sizeWays(h.contextOf(h.live.doc));
const TURNED = { orient: { q: 1, flop: false } };
const HALF = { cx: 0.5, cy: 0.5, w: 0.5, h: 0.5 };

describe("the ways between a size as it is stored and as it is shown", () => {
  it("are none on a photo alone, whatever its margins were or will be", () => {
    const { attached } = waysOf(opened());
    expect(attached.isSame).toBe(true);
    for (const size of [0.1, 1 / 3, 90]) expect([attached.shown(size), attached.stored(size)]).toEqual([size, size]);
  });

  // [what is done, the output's width in px, the short edge of what the crop keeps]
  it.each([
    ["a crop", (h) => geometry(h, { crop: HALF }), 3000, 2000],
    ["margins", (h) => margins(h, { left: 0.25, right: 0.5 }), 6000 + 0.75 * 4000, 4000],
    ["a quarter turn", (h) => geometry(h, TURNED), 4000, 4000],
    ["all of them", (h) => {
      geometry(h, { ...TURNED, crop: HALF });
      margins(h, { left: 0.1, right: 0.1, bottom: 0.4 });
    }, 2000 + 0.2 * 2000, 2000],
    ["a photo that is straightened", (h) => geometry(h, { angle: 5, crop: HALF }), 3000, 2000],
  ])("are by the output's width: %s", (_what, change, width, short) => {
    const h = opened();
    change(h);
    const { attached, placed } = waysOf(h);
    expect(attached.isSame).toBe(false);
    expect(attached.shown(90)).toBeCloseTo((90 * 6000) / width, 9);
    expect(placed.shown(90)).toBeCloseTo((90 * short) / width, 9);
    for (const way of [attached, placed]) expect(way.stored(way.shown(90))).toBeCloseTo(90, 9);
  });

  it("have a size on the artboard shown by the photo's width also where there are no margins", () => {
    const { placed } = waysOf(opened());
    expect(placed.shown(90)).toBeCloseTo(60, 9);
    expect(placed.stored(60)).toBeCloseTo(90, 9);
    // What a node there has none of is written out as its default.
    expect(placed.isSame).toBe(false);
  });
});

// Held against the way they went when a panel wrote v1 layers, to the last bit: a size is
// stored in a document, and one that is off in its last digit is another edit. Those functions
// go with the v1 layers, and this with them.
describe("the ways of the v1 layers", () => {
  let seed = 7;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const between = (from, to) => from + (to - from) * random();
  const pick = (items) => items[Math.floor(random() * items.length)];
  const SIDES = ["top", "right", "bottom", "left"];
  const sizes = () => Object.fromEntries(LAYER_SIZE_FIELDS.text.map((field) => [field, pick([between(0.1, 400), Math.ceil(between(1, 200)), -between(1, 30)])]));
  const TEXT = { type: "text", text: "a", x: 0.4, y: 0.6, rotation: 0 };

  const BOX_WIDTH = 0.2; // of `p`, in R

  // A photo of any shape, turned, straightened and cut, with margins or none, as a history has it.
  function anyCtx() {
    const s1 = { w: Math.round(between(500, 9000)), h: Math.round(between(500, 9000)) };
    const [w, h] = random() < 0.3 ? [1, 1] : [between(0.1, 0.9), between(0.1, 0.9)];
    const of = {
      orient: { q: Math.floor(random() * 4), flop: random() < 0.5 }, angle: w < 1 && random() < 0.4 ? between(-20, 20) : 0,
      crop: { cx: between(w / 2, 1 - w / 2), cy: between(h / 2, 1 - h / 2), w, h },
    };
    const pad = Object.fromEntries(SIDES.map((side) => [side, 0]));
    if (random() < 0.6) for (const side of SIDES) pad[side] = pick([0, between(0, 0.6)]);
    const frames = makeFrames(of, { s1 });
    const short = Math.min(frames.s3.w, frames.s3.h);
    const box = { x: pad.left, y: pad.top, w: frames.s3.w / short, h: frames.s3.h / short };
    const layout = { size: { w: box.w + pad.left + pad.right, h: box.h + pad.top + pad.bottom }, pad, photo: { box }, texts: {}, logos: {}, boxes: { p: { matrix: [BOX_WIDTH, 0, 0.5, 0, 0.1, 0.5, 0, 0, 1] } } };
    return { geometry: of, s1, layout, frames };
  }

  it("are these, bit for bit, on 100,000 sizes at random", () => {
    const board = { w: 2, h: 2, left: 0, top: 0 };
    const OF_A_PICTURE = [...LAYER_SIZE_FIELDS.image, "scale"];
    let held = 0;
    const others = [];
    const hold = (what, now, was, fields = LAYER_SIZE_FIELDS.text) => {
      for (const field of fields) {
        held += 1;
        if (!Object.is(now[field], was[field])) others.push([what, field, now[field], was[field]]);
      }
    };
    const through = (way, of) => Object.fromEntries(LAYER_SIZE_FIELDS.text.map((field) => [field, way(of[field])]));
    while (held < 100000) {
      const { geometry: of, s1, layout, frames } = anyCtx();
      const { attached, placed } = sizeWays({ frames, layout });
      const basis = shownBasisOf({ geometry: of, s1, layout });
      const [node, typed] = [{ ...TEXT, ...sizes() }, { ...TEXT, id: "p", ...sizes() }];
      const [stored] = basis.fromDisplay([typed]);
      const [on, p] = [{ ...node, id: "on", anchor: { u: 0.5, v: 0.5 }, occlusion: null }, { ...node, id: "p", place: {} }];
      hold("attached, shown", through(attached.shown, node), basis.toDisplay([legacyFromNode(on, frames, layout)])[0]);
      hold("attached, stored", through(attached.stored, typed), attachedFromLegacy(stored, frames));
      hold("placed, shown", through(placed.shown, node), basis.toDisplay([legacyFromNode(p, frames, layout)])[0]);
      // On a target of any width: a picture's own width too, and with what it has none of.
      const k = pick([1, between(0.01, 3)]);
      const drawnOf = (side, one) => sizesOnTarget(one, { side, frames, k });
      hold("attached, drawn", drawnOf("photo", on), scaledSizes(legacyFromNode(on, frames, layout), k));
      hold("placed, drawn", drawnOf("board", p), scaledSizes(legacyFromNode(p, frames, layout), k));
      const { shadowX, glowBlur } = node;
      for (const some of [{ shadowX, glowBlur, scale: between(0.01, 2) }, { shadowX }]) {
        const picture = { type: "image", source: { kind: "file", path: "/a.png" }, ...some };
        const [onPhoto, onBoard] = [{ ...picture, id: "on", anchor: on.anchor }, { ...picture, id: "p", place: {}, scale: BOX_WIDTH }];
        hold("attached picture, drawn", drawnOf("photo", onPhoto), scaledSizes(legacyFromNode(onPhoto, frames, layout), k), OF_A_PICTURE);
        hold("placed picture, drawn", drawnOf("board", onBoard), scaledSizes(legacyFromNode(onBoard, frames, layout), k), OF_A_PICTURE);
      }
      hold("placed, stored", through(placed.stored, typed), placedFromLegacy(stored, frames, board, { measure: () => 1 }));
    }
    expect(others.slice(0, 5)).toEqual([]);
  });
});
