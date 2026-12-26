// What the photo is seen with besides its picture, all of it made for one picture: the LUT's
// grade of it, how near each part of it is, for what goes behind the subject, and the colours
// of a background that is made of it. A picture is put in place of another only once all of
// that is there, so that no frame has the one without the other. And the colours a file of it
// is saved in, which are the stage's.

import { backgroundMode, lutOf } from "../doc/canvasCommands";
import { boardOf, photoOf } from "../doc/commands";
import { leavesOn } from "../doc/nodeTree";
import { sourceIdOf } from "../doc/photoSources";
import { turnedPreview } from "./photoPictures";

const isBehind = ({ occlusion }) => !!occlusion && occlusion.z < 1;

/**
 * What a document needs made of the picture its photo is drawn from.
 * @param {object} doc
 * @param {object} options
 *   picture: that one, held (photoPictures.js)
 *   pixelPath: the file its pixels are read from: the copy held of one that was written over
 *   wantsColors: its colours are asked for whatever the background is (the frame's panels)
 */
export function lookOf(doc, { picture, pixelPath, wantsColors }) {
  const { geometry, adjustments } = photoOf(doc);
  return {
    sid: sourceIdOf(doc), picture, pixelPath,
    lut: lutOf(adjustments),
    geometry,
    hasDepth: leavesOn(doc, "photo").some(isBehind),
    hasColors: wantsColors || backgroundMode(boardOf(doc).fill) === "palette",
  };
}

// The picture as the crop tool turns it, under the LUT: what its colours are of.
function turnedLook({ picture, lut, geometry: { orient } }, { lutTool }) {
  return { base: turnedPreview(picture.preview, orient), s1: picture.size, grade: lutTool.gradeOf(picture.preview, lut, orient) };
}

/** Whether nothing of it is left to make, by the hooks that make it, `tools`: useLutTool's,
 *  useSceneDepth's and usePlainLayer's. What could not be made counts: the photo is shown
 *  without it, as where it was opened with that picture. */
export function isLookReady(look, tools) {
  const { sid, picture: { preview, rendition }, lut, geometry, hasDepth, hasColors } = look;
  return tools.lutTool.isReady(preview, lut)
    && (!hasDepth || tools.depth.isReady({ sid, rendition }))
    && (!hasColors || tools.plain.isReady(turnedLook(look, tools), geometry));
}

/** Until all of it is made, or could not be. Never rejects. */
export async function prepareLook(look, tools) {
  const { sid, picture: { preview, rendition }, pixelPath, lut, geometry, hasDepth, hasColors } = look;
  await Promise.all([
    tools.lutTool.prepare(preview, lut),
    hasDepth && !tools.depth.isReady({ sid, rendition }) && tools.depth.prepare({ sid, rendition, pixelPath }),
  ]);
  // The colours are of the graded one.
  if (hasColors) await tools.plain.prepare(turnedLook(look, tools), geometry);
}

/** The colours the stage has a background of the photo's colours in, for a file of this look:
 *  { top, bottom }. Null where nothing is made of them, and where they are not all read yet, of
 *  its picture, its turn and cut and its LUT: a file's are then worked out from the photo
 *  (canvas2d's paint). */
export function colorsOfLook(look, tools) {
  const { lut, geometry, hasColors } = look;
  if (!hasColors) return null;
  const { grade, ...turned } = turnedLook(look, tools);
  if (!(lut?.strength > 0)) return tools.plain.colorsOf({ ...turned, grade: null }, geometry, 0);
  return grade && tools.plain.colorsOf({ ...turned, grade }, geometry, lut.strength);
}
