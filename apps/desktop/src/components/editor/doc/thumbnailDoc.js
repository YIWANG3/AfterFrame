// A template's thumbnail is of the photo as it is seen, made small (useFrameTool): its
// document is that small picture's, uncut and unturned, with all the rest of the edit on
// it, as large as it is on the photo. What tells one set of thumbnails from another is in
// the document but for the template on it (thumbnailKey).

import { geometryFromLegacy, makeFrames, stableHash } from "../../../../shared/editGeometry.mjs";
import { boardOf, photoOf } from "./commands";
import { frameOf, ownCanvas } from "./frameCommands";
import { scaledNodeSizes } from "./nodeSizes";

const UPRIGHT = geometryFromLegacy({});

/**
 * The document of `doc` drawn on `small`, the photo as it is seen (cropped, turned,
 * straightened and graded): the photo is `small` whole, not cut, turned or graded again;
 * what is attached to it is where it was on what is seen, as large next to it; the rest
 * (the artboard, what is on it, the template there is) as it is.
 * @param {object} doc  the edit's
 * @param {{ width, height }} small
 */
export function thumbnailBase(doc, small) {
  const photo = photoOf(doc);
  const { sid } = photo.source;
  const source = doc.sources[sid];
  // Of a photo one high: attached nodes are of its width (frames.unit.attached).
  const frames = makeFrames(photo.geometry, { s1: { w: source.s1Aspect, h: 1 } });
  const toSeen = frames.P("S1n", "S3n");
  const k = frames.s1.w / frames.s3.w;
  const moved = (node) => {
    if (node.type === "shape" || !node.anchor) return node;
    const [u, v] = toSeen([node.anchor.u, node.anchor.v]);
    return { ...node, anchor: { ...node.anchor, u, v }, ...scaledNodeSizes(node, k) };
  };
  const seen = { ...photo, geometry: UPRIGHT, adjustments: [], children: photo.children.map(moved) };
  const board = boardOf(doc);
  return {
    ...doc,
    sources: { ...doc.sources, [sid]: { ...source, s1Aspect: small.width / small.height } },
    artboards: doc.artboards.map((each) => (each === board
      ? { ...board, children: board.children.map((node) => (node === photo ? seen : node)) }
      : each)),
  };
}

/**
 * What the thumbnails of `doc` are drawn from in it: all but what any template put on in
 * place of the one there is would replace (the template, its background, margins and
 * camera, the export), with the ratio and the photo's style the user's own (ownCanvas).
 * The same for the same, whatever template is on.
 */
export function thumbnailKey(doc) {
  const board = boardOf(doc);
  const frame = frameOf(doc);
  const photo = photoOf(doc);
  const own = ownCanvas(doc);
  const { fill: _fill, export: _export, name: _name, size: { pad: _pad, target: _target, aspect: _aspect, ...size }, children, ...rest } = board;
  return stableHash({
    sources: doc.sources,
    board: {
      ...rest,
      size: { ...size, aspect: own.aspect },
      children: children.filter((node) => node !== frame).map((node) => (node === photo ? { ...photo, style: own.photo } : node)),
    },
  });
}
