import { describe, expect, it } from "vitest";
import { validateDoc } from "../../../../../shared/editDocument.mjs";
import { d4FromLegacy } from "../../../../../shared/editGeometry.mjs";
import { boardOf, photoOf } from "../commands";
import { newText, newWash } from "../newNodes";
import { placeIn } from "../nodeTree";
import { geometry, margins, opened, put } from "./edit";
import { attach, dragOf, onPhoto, overPhoto, pictureOf, place, placeOver, seenAt } from "./overPhoto";

const text = () => newText({ text: "Hi", fontSize: 40, shadowBlur: 6 }, { id: "t" });
const picture = () => pictureOf({ src: "data:image/png;base64,AA", natural: { w: 900, h: 300 } }, { scale: 0.2 }, { id: "p" });

const GEOMETRIES = [
  ["upright", {}],
  ["turned", { orient: d4FromLegacy({ quarterTurns: 1, flipX: true }) }],
  ["cut to one side and straightened", { orient: d4FromLegacy({ quarterTurns: 3 }), angle: 7, crop: { cx: 0.45, cy: 0.52, w: 0.4, h: 0.45 } }],
];
function photo(patch) {
  const h = opened();
  if (Object.keys(patch).length) geometry(h, patch);
  margins(h, { top: 0.2, right: 0.2, bottom: 0.4, left: 0.2 });
  return h;
}
const sound = (h) => expect(validateDoc(h.live.doc)).toEqual([]);
const near = (value) => expect.closeTo(value, 9);

describe.each(GEOMETRIES)("over a photo that is %s", (_name, patch) => {
  it("a thing is where it is put and as large, on either side, all of them one step", () => {
    const [onIt, below] = [{ x: 0.42, y: 0.55 }, { x: 0.5, y: 0.8 }];
    for (const [there, side] of [[attach, "photo"], [place, "board"]]) {
      const h = photo(patch);
      const { index } = h;
      there(h, { node: text(), at: onIt }, { node: picture(), at: below });
      expect(h.index).toBe(index + 1);
      sound(h);
      expect(seenAt(h, "t")).toMatchObject({ x: near(onIt.x), y: near(onIt.y), fontSize: near(40), shadowBlur: near(6), depth: 1 });
      expect(seenAt(h, "p")).toMatchObject({ x: near(below.x), y: near(below.y), scale: near(0.2) });
      for (const id of ["t", "p"]) expect(placeIn(h.live.doc, id).side).toBe(side);
    }
  });

  it("a drag ends where it is told, along the axes it is told", () => {
    const h = photo(patch);
    place(h, { node: text(), at: { x: 0.4, y: 0.4 } });
    const { index } = h;
    const drag = dragOf(h, "t", { judges: "panel" });
    drag.to({ x: 0.5, y: 0.6 });
    expect(seenAt(h, "t")).toMatchObject({ x: near(0.5), y: near(0.6) });
    drag.to({ y: 0.55 });
    expect(seenAt(h, "t")).toMatchObject({ x: near(0.4), y: near(0.55), fontSize: near(40) });
    expect(h.index).toBe(index);
    drag.drop();
    expect(h.index).toBe(index + 1);
  });
});

it("a corner of the photo is at 0 and at 1 of it", () => {
  const h = photo({});
  const { layout: { photo: { box } } } = h.contextOf(h.live.doc);
  expect(placeOver(h, { x: box.x, y: box.y })).toEqual({ x: near(0), y: near(0) });
  expect(placeOver(h, { x: box.x + box.w, y: box.y + box.h })).toEqual({ x: near(1), y: near(1) });
});

it("one behind the subject says how far, and a wash has no place", () => {
  const h = photo({});
  attach(h, { node: text(), at: { x: 0.5, y: 0.5 }, depth: 0.4 });
  expect(seenAt(h, "t").depth).toBe(0.4);
  expect(photoOf(h.live.doc).masks).toHaveLength(1);
  put(h, [newWash({ mode: "solid", color: "#000000", edge: "bottom", coverage: 1 }, { id: "w" })]);
  const wash = placeIn(h.live.doc, "w").node;
  expect(overPhoto(wash, h.contextOf(h.live.doc))).toEqual({ ...wash, depth: 1 });
});

it("a drag begun over the photo ends beside it as a thing of the artboard, and is no step until it is let go of", () => {
  const h = photo({});
  attach(h, { node: text(), at: { x: 0.5, y: 0.5 } });
  const { index } = h;
  const drag = dragOf(h, "t");
  drag.to({ x: 0.5, y: 1.2 });
  expect([placeIn(h.live.doc, "t").side, h.index]).toEqual(["board", index]);
  expect(seenAt(h, "t")).toMatchObject({ x: near(0.5), y: near(1.2) });
  drag.drop();
  expect(h.index).toBe(index + 1);
  expect(boardOf(h.live.doc).children.map(({ id }) => id)).toContain("t");
});

it("a node for `put` is attached as far behind the subject as it says, in front unless it does", () => {
  const h = photo({});
  expect(onPhoto(h, text(), { x: 0.5, y: 0.5 }).occlusion).toBe(1);
  expect(onPhoto(h, text(), { x: 0.5, y: 0.5 }, 0.3)).toMatchObject({ occlusion: 0.3, anchor: { u: near(0.5), v: near(0.5) } });
});
