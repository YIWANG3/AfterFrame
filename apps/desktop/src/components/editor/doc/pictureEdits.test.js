// A picture the user put there is cropped, graded and rounded as the photo is (pictureEdits.js).

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DEFAULT_GEOMETRY, EDITED_PICTURE_PROCESS, PROCESS_VERSION } from "../../../../shared/editDocument.mjs";
import { makeFrames } from "../../../../shared/editGeometry.mjs";
import { quadOfNode } from "./boardLayers";
import { setLook } from "./fieldCommands";
import { placeIn } from "./nodeTree";
import { lutOf, setLut } from "./canvasCommands";
import { photoOf, setNodeFields } from "./commands";
import {
  cornersOf, geometryOfPicture, lutOfPicture, lutsOfPictures, pictureOfSelection, setPictureCrop, setPictureLut, withoutLut,
} from "./pictureEdits";
import { framed, openBoard, ownLogo, ownSticker } from "./testing/boardEdit";
import { stubbedDocument } from "./testing/todaysFrame";

beforeAll(() => { vi.stubGlobal("document", stubbedDocument()); });
afterAll(() => vi.unstubAllGlobals());

const SIZE = { w: 900, h: 300 }; // ownSticker's
const LUT = { id: "swap", name: "Swap", strength: 0.6 };
const ctxOf = ({ board, env, doc }) => ({ ...board.contextOf(doc), env, layoutOf: board.layoutOf });
const nodeOf = (edit) => placeIn(edit.doc, "cat").node;
const sides = [
  ["on the photo", () => openBoard().attach(ownSticker({ x: 0.4, y: 0.4, scale: 0.3, rotation: 20 }))],
  ["on the artboard", () => framed("bar-full").add(ownSticker({ rotation: 20 }))],
];
// Where a point of the picture itself is, on the artboard.
function seenAt(edit, point) {
  const { s3, P } = makeFrames(geometryOfPicture(nodeOf(edit)), { s1: SIZE });
  const ctx = ctxOf(edit);
  const [from, right, , down] = ctx.layout.boxes.cat?.quad ?? quadOfNode(nodeOf(edit), ctx);
  const [x, y] = P("S1", "S3")(point);
  return [0, 1].map((i) => from[i] + (right[i] - from[i]) * (x / s3.w) + (down[i] - from[i]) * (y / s3.h));
}
const crop = (edit, geometry, more) => edit.set(setPictureCrop(edit.doc, "cat", geometry, { ctx: ctxOf(edit), head: edit.head, ...more }));
const CUT = { ...DEFAULT_GEOMETRY, crop: { cx: 0.6, cy: 0.45, w: 0.4, h: 0.5 } };

describe.each(sides)("a picture %s", (_, opened) => {
  it("keeps what a crop leaves of it where it is, and as large", () => {
    const edit = opened();
    const points = [[540, 135], [400, 100], [700, 200]];
    const were = points.map((point) => seenAt(edit, point));
    crop(edit, CUT).commit();
    points.forEach((point, i) => seenAt(edit, point).forEach((v, axis) => expect(v).toBeCloseTo(were[i][axis], 9)));
    expect(nodeOf(edit).process).toBe(EDITED_PICTURE_PROCESS);
  });

  it("is where it was once a drag of the crop is back where it began, and once that is undone", () => {
    const edit = opened();
    const { doc, steps } = edit;
    const from = { doc, ctx: ctxOf(edit) };
    for (const cx of [0.55, 0.5, 0.4]) crop(edit, { ...CUT, crop: { ...CUT.crop, cx } }, { from });
    crop(edit, DEFAULT_GEOMETRY, { from }).commit();
    expect(edit.steps).toBe(steps);
  });

  it("is graded, rounded and as it was again, each a step", () => {
    const edit = opened();
    const { steps } = edit;
    edit.run((doc, head) => setPictureLut(doc, "cat", LUT, head));
    expect(lutOfPicture(nodeOf(edit))).toMatchObject(LUT);
    edit.run((doc, head) => setLook(doc, "cat", cornersOf(nodeOf(edit), 40), { ctx: ctxOf(edit), head }));
    expect(nodeOf(edit)).toMatchObject({ style: { radius: 40 }, process: EDITED_PICTURE_PROCESS });
    expect(edit.steps).toBe(steps + 2);
    edit.run((doc, head) => setPictureLut(doc, "cat", null, head));
    edit.run((doc, head) => setLook(doc, "cat", cornersOf(nodeOf(edit), 0), { ctx: ctxOf(edit), head }));
    expect(nodeOf(edit)).toMatchObject({ style: null, adjustments: [], process: PROCESS_VERSION });
  });
});

it("Crop and the LUT are of one selected picture, and of the photo with a logo, two or none", () => {
  const { doc } = openBoard().attach(ownSticker({ y: 0.4 })).attach(ownSticker({ id: "dog", y: 0.6 })).attach(ownLogo({ y: 0.5 }));
  expect(pictureOfSelection(doc, new Set(["cat"]))?.id).toBe("cat");
  for (const ids of [[], ["cam"], ["cat", "dog"], ["photo"], ["gone"]]) expect(pictureOfSelection(doc, new Set(ids)), ids.join()).toBeNull();
});

it("a LUT is taken off the photo and every picture that has it, hidden ones too, and no other LUT", () => {
  const OTHER = { ...LUT, id: "other" };
  const edit = framed("bar-full").add(ownSticker({ id: "board" })).attach(ownSticker({ id: "kept" })).attach(ownSticker({ id: "hidden" }));
  edit.run((doc) => setPictureLut(setPictureLut(setPictureLut(setLut(doc, LUT), "board", LUT), "kept", OTHER), "hidden", LUT));
  edit.run((doc) => setNodeFields(doc, "hidden", { visible: false }));
  const lutsOf = (doc) => [lutOf(photoOf(doc).adjustments), ...["board", "kept", "hidden"].map((id) => lutOfPicture(placeIn(doc, id).node))].map((lut) => lut?.id ?? null);
  expect(lutsOf(edit.doc)).toEqual(["swap", "swap", "other", "swap"]);
  const doc = withoutLut(edit.doc, "swap");
  expect(lutsOf(doc)).toEqual([null, null, "other", null]);
  expect(placeIn(doc, "board").node.process).toBe(PROCESS_VERSION);
  expect(withoutLut(doc, "swap")).toBe(doc);
});

it("the pictures' LUTs are those they are drawn with, each once, without the photo's", () => {
  const edit = openBoard().attach(ownSticker({ id: "a" })).attach(ownSticker({ id: "b" })).attach(ownSticker({ id: "c" }));
  edit.run((doc) => setLut(doc, { ...LUT, id: "photo" }));
  expect(lutsOfPictures(edit.doc)).toEqual([]);
  edit.run((doc) => setPictureLut(setPictureLut(setPictureLut(doc, "a", LUT), "b", { ...LUT, strength: 1 }), "c", { ...LUT, id: "none", strength: 0 }));
  expect(lutsOfPictures(edit.doc)).toEqual(["swap"]);
});
