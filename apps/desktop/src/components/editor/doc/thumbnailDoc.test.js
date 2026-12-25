// A template's thumbnail is drawn from a small picture of the photo as it is seen
// (thumbnailDoc.js): what is on the photo is where it was on what is seen, as large; and
// one set of thumbnails is told from another by all of the edit but the template on it.

import { describe, expect, it } from "vitest";
import { createGroup, validateDoc } from "../../../../shared/editDocument.mjs";
import { affine, geometryFromLegacy } from "../../../../shared/editGeometry.mjs";
import { photoPoint } from "../../../testing/photoPoint";
import { boardOf, mapAttached, patchBoard, patchPhoto, photoOf } from "./commands";
import { builtin, framed, openBoard, ownText } from "./testing/boardEdit";
import { EXIF, envOf } from "./testing/todaysFrame";
import { adjustmentsFromLegacy } from "./testing/v1Edit";
import { resolveArtboard } from "./layout";
import { gathered, placeIn } from "./nodeTree";
import { thumbnailBase, thumbnailDepth, thumbnailKey } from "./thumbnailDoc";

const env = envOf(EXIF["Canon R5"]);
// Of 6000 × 4000, turned a quarter and straightened by 7°, a crop 2000 × 3600 of it.
const GEOMETRY = geometryFromLegacy({ quarterTurns: 1, freeAngle: 7, normalizedCrop: { x: 0.1, y: 0.2, width: 0.5, height: 0.6 } });
const SMALL = { width: 260, height: 468 };

const edited = () => openBoard().geometry(GEOMETRY)
  .attach(ownText({ id: "words", text: "Words", x: 0.3, y: 0.7, fontSize: 60, rotation: 12 }));

// Where a node is next to the photo: the corners of its box in the photo's box, in
// fractions of it.
function onPhoto(doc, id) {
  const layout = resolveArtboard(doc, env);
  const { box } = layout.photo;
  return layout.boxes[id].quad.flatMap(([x, y]) => [(x - box.x) / box.w, (y - box.y) / box.h]);
}

describe("a thumbnail's document", () => {
  it("is of the small picture, whole: not cut, turned, straightened or graded again", () => {
    const { doc } = edited().run((d) => patchPhoto(d, { adjustments: adjustmentsFromLegacy({ id: "lut-1", name: "Film", strength: 0.8 }) }));
    expect(photoOf(doc).adjustments).toHaveLength(1);
    const base = thumbnailBase(doc, SMALL);
    expect(validateDoc(base)).toEqual([]);
    const photo = photoOf(base);
    expect(photo.geometry).toEqual(geometryFromLegacy({}));
    expect(photo.adjustments).toEqual([]);
    expect(base.sources[photo.source.sid].s1Aspect).toBe(SMALL.width / SMALL.height);
    expect(Object.keys(base.sources)).toEqual(Object.keys(doc.sources));
  });

  it("has what is on the photo where it was on what is seen, as large next to it", () => {
    const { doc } = edited();
    const base = thumbnailBase(doc, SMALL);
    const [before, after] = [onPhoto(doc, "words"), onPhoto(base, "words")];
    expect(before).toHaveLength(8);
    after.forEach((at, i) => expect(at, `corner ${i >> 1}`).toBeCloseTo(before[i], 9));
    expect(photoOf(base).children[0].rotation).toBe(photoOf(doc).children[0].rotation);
  });

  it("has what is in a group on the photo there too, with the group as it is", () => {
    const edit = edited();
    const flat = thumbnailBase(edit.doc, SMALL);
    const { doc } = edit.run((d) => gathered(gathered(d, ["words"], createGroup({ id: "h" })), ["h"], createGroup({ id: "g", opacity: 50 })));
    const base = thumbnailBase(doc, SMALL);
    expect(placeIn(base, "words")).toMatchObject({ groups: ["g", "h"], node: photoOf(flat).children[0] });
    expect(photoOf(base).children[0]).toMatchObject({ id: "g", opacity: 50 });
  });

  it("has the artboard and what is on it as they are", () => {
    const { doc } = framed("bar-id").geometry(GEOMETRY);
    const base = thumbnailBase(doc, SMALL);
    expect(boardOf(base).children.filter(({ id }) => id !== photoOf(base).id)).toEqual(boardOf(doc).children.filter(({ id }) => id !== photoOf(doc).id));
    expect([boardOf(base).size, boardOf(base).fill, base.components]).toEqual([boardOf(doc).size, boardOf(doc).fill, doc.components]);
  });
});

// The depth field is of the photo's own pixels, which the thumbnail's document has not got:
// its plan is told where they are on the small picture (R4's 乙 15).
describe("where the photo's depth is on a thumbnail's small picture", () => {
  it("is where what is seen of each point is on it, turned, straightened and cropped", () => {
    const { doc } = edited();
    const aspect = doc.sources[photoOf(doc).source.sid].s1Aspect;
    const { s1, toS1 } = thumbnailDepth(doc, SMALL);
    expect(s1).toEqual({ w: aspect, h: 1 });
    // The content of the crop, 0.5 × 0.6 of the photo turned a quarter.
    const state = { s1, quarterTurns: 1, freeAngle: 7, normalizedCrop: { x: 0.1, y: 0.2, width: 0.5, height: 0.6 } };
    const content = { w: 0.5 * s1.h, h: 0.6 * s1.w };
    for (const [fx, fy] of [[0.1, 0.2], [0.9, 0.4], [0.5, 0.5], [0.25, 0.95], [0, 0], [1, 1]]) {
      const [u, v] = photoPoint(fx * content.w, fy * content.h, state);
      const [x, y] = affine.apply(toS1, [u * s1.w, v * s1.h]);
      expect(x).toBeCloseTo(fx * SMALL.width, 6);
      expect(y).toBeCloseTo(fy * SMALL.height, 6);
    }
  });
});

describe("what tells one set of thumbnails from another", () => {
  it("is not the template on it, nor its margins, background or camera, nor the ratio a template said", () => {
    const edit = edited();
    const key = thumbnailKey(edit.doc);
    for (const id of ["bar-id", "camera-screen", "overlay-exif", "palette-card"]) {
      expect(thumbnailKey(edit.template(builtin(id)).doc), id).toBe(key);
    }
  });

  it("is what is on the photo and on the artboard, the ratio and the photo's style the user gave, and the photo", () => {
    const edit = edited().template(builtin("bar-id"));
    const key = thumbnailKey(edit.doc);
    const words = edit.run((d) => mapAttached(d, (node) => (node.id === "words" ? { ...node, text: "Other words" } : node))).doc;
    expect(photoOf(words).children[0].text).toBe("Other words");
    expect(thumbnailKey(words)).not.toBe(key);
    const board = edited().template(builtin("bar-id"));
    const ratio = board.run((d) => patchBoard(d, { size: { ...boardOf(d).size, aspect: "4:5" } })).doc;
    expect(thumbnailKey(ratio)).not.toBe(key);
    const style = board.run((d) => patchPhoto(d, { style: { radius: 10, shadow: 20 } })).doc;
    expect(thumbnailKey(style)).not.toBe(thumbnailKey(ratio));
    expect(thumbnailKey(edited().geometry(geometryFromLegacy({})).doc)).not.toBe(thumbnailKey(edited().doc));
  });
});
