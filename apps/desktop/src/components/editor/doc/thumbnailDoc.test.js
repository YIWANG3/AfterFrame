// A template's thumbnail is drawn from a small picture of the photo as it is seen
// (thumbnailDoc.js): what is on the photo is where it was on what is seen, as large; and
// one set of thumbnails is told from another by all of the edit but the template on it.

import { describe, expect, it } from "vitest";
import { validateDoc } from "../../../../shared/editDocument.mjs";
import { geometryFromLegacy } from "../../../../shared/editGeometry.mjs";
import { boardOf, mapAttached, patchBoard, patchPhoto, photoOf } from "./commands";
import { builtin, framed, openBoard, ownText } from "./testing/boardEdit";
import { EXIF, envOf } from "./testing/todaysFrame";
import { resolveArtboard } from "./layout";
import { adjustmentsFromLegacy } from "./legacy";
import { thumbnailBase, thumbnailKey } from "./thumbnailDoc";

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
    expect(validateDoc(base, { transition: true })).toEqual([]);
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

  it("has the artboard and what is on it as they are", () => {
    const { doc } = framed("bar-id").geometry(GEOMETRY);
    const base = thumbnailBase(doc, SMALL);
    expect(boardOf(base).children.filter(({ id }) => id !== photoOf(base).id)).toEqual(boardOf(doc).children.filter(({ id }) => id !== photoOf(doc).id));
    expect([boardOf(base).size, boardOf(base).fill, base.components]).toEqual([boardOf(doc).size, boardOf(doc).fill, doc.components]);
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
