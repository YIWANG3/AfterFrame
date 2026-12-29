// What is done to a picture put on the photo or on the artboard: its crop, its LUT and its round
// corners, in the same fields as the photo's (geometry, adjustments, style).
//
// Each is a command as canvasCommands.js has them, of the one node: one that says what there is
// changes nothing, and one that says what the history's current step has is that step's own.

import { DEFAULT_GEOMETRY, EDITED_PICTURE_PROCESS, PROCESS_VERSION, isAddedPicture, valueEquals } from "../../../../shared/editDocument.mjs";
import { affine, makeFrames } from "../../../../shared/editGeometry.mjs";
import { lutsIn } from "../../../../shared/editRecipe.mjs";
import { patchPhotoStyle } from "../photoStyle";
import { lookOfPicture } from "../render/editedPicture";
import { pinsAfter } from "./transformNodes";
import { adjustmentsOf, lutOf, setLut } from "./canvasCommands";
import { setNodeFields } from "./commands";
import { pictureShapeOf } from "./layout";
import { placeIn } from "./nodeTree";
import { sameLut } from "./same";

/** The picture of this id that can be cropped, graded and rounded as the photo is: one the user
 *  put there, no logo and no handwriting. Else null. */
export function pictureIn(doc, id) {
  const node = placeIn(doc, id)?.node;
  return isAddedPicture(node) ? node : null;
}

/** The one picture selected, of those: what Crop and LUT are of instead of the photo. Or null. */
export const pictureOfSelection = (doc, ids) => (ids.size === 1 ? pictureIn(doc, [...ids][0]) : null);

export const geometryOfPicture = (node) => node.geometry ?? DEFAULT_GEOMETRY;
export const lutOfPicture = (node) => (node.adjustments?.length ? lutOf(node.adjustments) : null);

/** Which version of the picture's fields it is of: what an app that does not draw it goes by. */
export const processOfPicture = (node) => (lookOfPicture(node) || lutOfPicture(node) ? EDITED_PICTURE_PROCESS : PROCESS_VERSION);

const put = (doc, node, fields) => setNodeFields(doc, node.id, { ...fields, process: processOfPicture({ ...node, ...fields }) });

/** Grades the picture with this LUT, { id, name, strength }, or with none (null). */
export function setPictureLut(doc, id, lut, head = null) {
  const node = pictureIn(doc, id);
  if (!node || sameLut(lutOfPicture(node), lut)) return doc;
  const own = head && pictureIn(head, id);
  return put(doc, node, { adjustments: own && sameLut(lutOfPicture(own), lut) ? own.adjustments ?? [] : adjustmentsOf(lut) });
}

/** The edit with this LUT, by its id, on none of its pictures: the photo and those added to it,
 *  seen or not. */
export function withoutLut(doc, lutId, head = null) {
  return lutsIn(doc).filter(({ lut }) => lut.id === lutId).reduce((next, { node }) => (
    isAddedPicture(node) ? setPictureLut(next, node.id, null, head) : setLut(next, null, head)
  ), doc);
}

/** The LUTs the added pictures are drawn with, by their ids, each once. */
export const lutsOfPictures = (doc) => [...new Set(
  lutsIn(doc).filter(({ node }) => isAddedPicture(node) && lookOfPicture(node)?.lut).map(({ lut }) => lut.id),
)];

/** The style with these round corners, 0 to 100: what the panel writes of a picture's, and the
 *  version it is of. */
export function cornersOf(node, radius) {
  const style = radius > 0 ? patchPhotoStyle(node.style, { radius }) : null;
  return { style, process: processOfPicture({ ...node, style }) };
}

/**
 * Crops, turns and straightens the picture: `geometry`, the whole of it. What is kept of it stays
 * where it is, as large as it is: the picture is made smaller and moved by as much.
 * @param {object} options
 *   ctx: the history's contextOf(doc); head: the document of its current step
 *   from: { doc, ctx } a drag began on. It is worked out from there, whatever the drag has made of
 *     it since
 */
export function setPictureCrop(doc, id, geometry, { ctx, head = null, from = null }) {
  const now = pictureIn(doc, id);
  if (!now) return doc;
  const next = { ...geometry, overflow: false, warp: null };
  const own = head && pictureIn(head, id);
  if (own && valueEquals(geometryOfPicture(own), next)) return put(doc, now, whereItIs(own));
  const began = from && pictureIn(from.doc, id);
  const [node, at] = began ? [began, from.ctx] : [now, ctx];
  if (valueEquals(geometryOfPicture(node), next)) return put(doc, now, whereItIs(node));

  const s1 = pictureShapeOf(node, at);
  if (!(s1?.w > 0 && s1?.h > 0)) return doc;
  const [was, will] = [geometryOfPicture(node), next].map((of) => makeFrames(of, { s1 }));
  // The middle of what is kept, on the picture as it was seen, from the middle of that.
  const [x, y] = was.P("S1", "S3")(will.P("S3", "S1")([will.s3.w / 2, will.s3.h / 2]));
  const off = { x: x - was.s3.w / 2, y: y - was.s3.h / 2 };
  const turned = (k) => affine.apply(affine.mul(affine.rotateDeg(node.rotation ?? 0), affine.scale(k)), [off.x, off.y]);

  if (!node.place) {
    const { frames } = at;
    const scale = node.scale ?? 0.4;
    const [dx, dy] = turned((scale * frames.unit.attached) / was.s3.w);
    const [ax, ay] = frames.P("S1n", "S3")([node.anchor.u, node.anchor.v]);
    const [u, v] = frames.P("S3", "S1n")([ax + dx, ay + dy]);
    return put(doc, now, { geometry: next, scale: (scale * will.s3.w) / was.s3.w, anchor: { ...node.anchor, u, v } });
  }
  const { matrix } = at.layout.boxes[id];
  const [cx, cy] = affine.apply(matrix, [0.5, 0.5]);
  const k = Math.hypot(matrix[0], matrix[3]) / was.s3.w;
  const [dx, dy] = turned(k);
  const size = { w: will.s3.w * k, h: will.s3.h * k };
  const pins = pinsAfter(node.place, { x: cx + dx, y: cy + dy }, size, node.rotation, {
    artboard: at.layout.size, moved: { h: Math.abs(dx) > 1e-9, v: Math.abs(dy) > 1e-9 }, isResized: true,
  });
  return put(doc, now, { geometry: next, height: size.h, place: { ...node.place, ...pins, of: "parent" } });
}

// All that a crop writes of a node.
const whereItIs = ({ geometry, scale, height, anchor, place }) => Object.fromEntries(
  Object.entries({ geometry: geometry ?? DEFAULT_GEOMETRY, scale, height, anchor, place }).filter(([, value]) => value !== undefined),
);
