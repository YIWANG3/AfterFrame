// What drawing a document comes to (docs/edit-document.md, 6.1): its size, the background,
// the camera, the photo and how it is cut and graded, and every node drawn over it, in the
// order they are drawn, each where it goes. A pure function of the document, its layout and
// the sizes of the pictures it has; the executors (render/executors) draw it and
// saveDocument.js writes what they drew.
//
// Its whole pixels are latticeOf's (R2's C4).

import { ADJUSTMENT_KINDS, PROCESS_VERSION } from "../../../../shared/editDocument.mjs";
import { affine, d4Dims, d4Invert, legacyFromGeometry, makeFrames, rasterize, sharpLattice } from "../../../../shared/editGeometry.mjs";
import { DEFAULT_QUALITY } from "../../../../shared/saveQuality.mjs";
import { isLayer, isOffBoard, offBoardIds } from "../doc/boardLayers";
import { featherOf, photoOf } from "../doc/commands";
import { fillToLegacy } from "../doc/legacy";
import { exportPxPerR, exportScaleOf, nativePxPerROf, nativeScale, savedScaleOf as savedInR } from "../doc/layout";
import { groupsAround, shownLeaves } from "../doc/nodeTree";
import { canvasActive, canvasMockupAsset, getNormalizedCrop } from "../imageMath";
import { steady } from "../../../utils/math";

const NO_PAD = { top: 0, right: 0, bottom: 0, left: 0 };
const EDGES = ["top", "right", "bottom", "left"];

// What a document is drawn for (6.1). The slices are no target: an export, cut into panels
// (saveDocument).
const TARGETS = new Set(["export", "thumbnail", "view", "layer"]);

// How far a layer alone is drawn (6.1): `geometry`, turned, mirrored, straightened and cut,
// at its own pixels (what the sticker tool finds a subject in); `before-lut`, the same but
// `maxEdge` long (the LUT thumbnails); `plain`, as it is seen, graded, cut of a turned
// picture of the photo (`tier`) as the preview cuts it. `finished` (a camera's screen, a
// thumbnail) is not drawn yet.
const LAYER_STAGES = ["geometry", "before-lut", "plain"];

// A ratio a:b, as a document has it ("4:5", or { w, h }), whose sides compare in whole
// numbers; null for none.
function ratioOf(aspect) {
  if (aspect && typeof aspect === "object") return aspect.w > 0 && aspect.h > 0 ? { a: aspect.w, b: aspect.h } : null;
  const m = typeof aspect === "string" && aspect.match(/^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/);
  const [a, b] = m ? [Number(m[1]), Number(m[2])] : [0, 0];
  return a > 0 && b > 0 ? { a, b } : null;
}

// What of the extra a ratio adds to an axis goes to its near side (left, top): half, and
// where it is odd the odd pixel to the far side, but where only the near side has a margin:
// a pixel of the background along the photo's far edge would be a line.
const nearShare = (extra, near, far) => (extra % 2 && far <= 0 && near > 0 ? Math.ceil(extra / 2) : Math.floor(extra / 2));

/**
 * The whole pixels of the target and where the photo is on it (R2's plan, section 8;
 * docs/edit-document.md 4.7): from the photo's own whole pixels, an axis at a time, the
 * same with a camera and without.
 *   1. k, the photo's scale: 1 for an export at its own pixels; else the export's px to the
 *      R over the photo's: its short edge saved (a camera's limit, a factor), or as it is
 *      cut, not rounded (a width, a long edge: what the layout's R is).
 *   2. The photo: rasterize(frames, k)'s size.
 *   3. Its margins, the ratio's apart: the user's and the camera's body (layout.pad less
 *      layout.bands), in R.
 *   4. An axis is the photo and its two margins rounded as one; the near margin rounded.
 *   5. A ratio widens the axis the whole numbers say is short, to round(the other × the
 *      ratio), the extra halved to the near side (nearShare). Not an axis the layout leaves
 *      without a margin on either side: there the crop is within a pixel of the ratio, the
 *      photo's edges are the file's, and a part of a pixel of the background would be a
 *      line along them (imageMath.resolveCanvasPad, the preview).
 *   6. An export of a width or a long edge in px is that long: the difference goes to that
 *      axis' far margin, or to the photo where it has none; with a ratio the other axis
 *      likewise.
 *   7. The far margins are what is left. None is less than nothing.
 * The photo is cut as the main process cuts it (cutOf).
 * @param {object} frames  makeFrames() of the photo, of the pixels it is drawn from
 * @param {object} layout  doc/layout.js's
 * @param {object} options
 *   board, the artboard; pxPerR, the export's px to the R (exportOf); scale, the export's
 *   scale as it is saved (savedScaleOf: a width or a long edge as large as the photo's own
 *   size or larger is that size), by default the photo's own; shrink, where it is drawn
 *   smaller than that (saveDocument's, under the canvas's limit), by how much: an export of
 *   a factor then, its width or long edge not held to the px asked
 * @returns {{ size, photo, k, cut, short, toTarget }} the target { w, h } and the photo's
 *   box on it { x, y, w, h }, both in its px; k, the photo's px on the target per px of
 *   it; cut, what is cut of the turned photo, in its px { x, y, width, height }, turned
 *   by the photo's angle about its centre (canvasHelpers.cutRotatedCrop); short, the
 *   photo's short edge on the target; toTarget, M(S3 → target px)
 */
export function latticeOf(frames, layout, { board, pxPerR: asked, scale = NATIVE, overflow = false, shrink = 1 }) {
  const saved = rasterize(frames, 1);
  const native = Math.min(saved.size.w, saved.size.h);
  const R3 = Math.min(frames.s3.w, frames.s3.h);
  const byPx = scale.mode === "width" || scale.mode === "long-edge";
  const pxPerR = asked * shrink;
  const k = shrink === 1 && scale.mode === "native" && Math.abs(asked - native) < 1e-9 ? 1 : pxPerR / (byPx ? R3 : native);
  const photo = { x: 0, y: 0, ...rasterize(frames, k).size };

  const user = { ...NO_PAD, ...board.size.pad };
  const margin = Object.fromEntries(EDGES.map((edge) => [edge, user[edge] + (layout.pad[edge] - layout.bands[edge])]));
  let w = photo.w + Math.round((margin.left + margin.right) * pxPerR);
  let h = photo.h + Math.round((margin.top + margin.bottom) * pxPerR);
  photo.x = Math.round(margin.left * pxPerR);
  photo.y = Math.round(margin.top * pxPerR);

  const ratio = ratioOf(board.size.aspect);
  const bare = (near, far) => layout.pad[near] < 1e-12 && layout.pad[far] < 1e-12;
  if (ratio && w * ratio.b < h * ratio.a && !bare("left", "right")) {
    const wider = Math.max(w, Math.round((h * ratio.a) / ratio.b));
    photo.x += nearShare(wider - w, margin.left, margin.right);
    w = wider;
  } else if (ratio && w * ratio.b > h * ratio.a && !bare("top", "bottom")) {
    const taller = Math.max(h, Math.round((w * ratio.b) / ratio.a));
    photo.y += nearShare(taller - h, margin.top, margin.bottom);
    h = taller;
  }

  if (byPx && shrink === 1) {
    // An axis made `length` long: its far margin takes the difference, or the photo.
    const pin = (axis, length) => {
      const [total, at, side] = axis === "w" ? [w, photo.x, "w"] : [h, photo.y, "h"];
      const far = total - at - photo[side];
      if (!(far > 0 && far + length - total >= 0)) photo[side] += length - total;
      if (axis === "w") w = length;
      else h = length;
    };
    const axis = scale.mode === "width" || layout.size.w >= layout.size.h ? "w" : "h";
    pin(axis, scale.px);
    if (ratio) pin(axis === "w" ? "h" : "w", Math.round(axis === "w" ? (scale.px * ratio.b) / ratio.a : (scale.px * ratio.a) / ratio.b));
  }

  if ([photo.x, photo.y, w - photo.x - photo.w, h - photo.y - photo.h].some((side) => side < 0) || photo.w < 1 || photo.h < 1) {
    throw new RangeError(`latticeOf: the photo ${photo.w}×${photo.h} at (${photo.x}, ${photo.y}) is not inside ${w}×${h}`);
  }
  const cut = cutOf(frames, saved, overflow);
  const turn = affine.mul(
    affine.translate(cut.width / 2, cut.height / 2),
    affine.rotateDeg(frames.angle),
    affine.translate(-(cut.x + cut.width / 2), -(cut.y + cut.height / 2)),
  );
  return {
    size: { w, h },
    photo,
    k,
    cut,
    short: Math.min(photo.w, photo.h),
    toTarget: affine.mul(affine.translate(photo.x, photo.y), affine.scale(photo.w / cut.width, photo.h / cut.height), turn, frames.M("S3", "S2")),
  };
}

// What the main process cuts of the photo's file (sharpLattice's): of a crop inside the
// photo, or of a straightened photo not cropped (an agent's, its corners empty), which is
// the size of the photo all the same (but of one so long that it is narrower turned). Null
// for any other crop past the photo's edges (an agent's), which only a canvas cuts
// (sharpRoute.js).
function mainCutOf(frames, saved) {
  const { crop, angle, s2 } = frames;
  const uncropped = [crop.cx - s2.w / 2, crop.cy - s2.h / 2, crop.w - s2.w, crop.h - s2.h].every((d) => Math.abs(d) < 1e-6);
  if (!saved.sharp && !(angle && uncropped)) return null;
  const lattice = sharpLattice(frames);
  return lattice.extract.width === saved.size.w && lattice.extract.height === saved.size.h ? lattice : null;
}

// What is cut of the turned photo, by a canvas and by the main process alike: the pixels
// the main process cuts, where it does (mainCutOf: whole ones, a box that rounds past an
// edge moved back, and with an angle turned about the point that samples the same). Else
// the box on whole pixels, and without an angle moved back inside, but a box an agent asks
// for out past the photo (`overflow`), which stays where it is.
function cutOf(frames, saved, overflow) {
  const { crop, angle, s2 } = frames;
  const { w, h } = saved.size;
  const lattice = mainCutOf(frames, saved);
  if (lattice) {
    const { extract, centreS2 } = lattice;
    return angle
      ? { x: centreS2.x - w / 2, y: centreS2.y - h / 2, width: w, height: h }
      : { x: extract.left, y: extract.top, width: extract.width, height: extract.height };
  }
  if (angle) return { x: crop.cx - w / 2, y: crop.cy - h / 2, width: w, height: h };
  return {
    x: heldIn(Math.round(crop.cx - crop.w / 2), w, s2.w, overflow),
    y: heldIn(Math.round(crop.cy - crop.h / 2), h, s2.h, overflow),
    width: w,
    height: h,
  };
}

// Where a cut `length` px long begins on a picture `whole` px long: inside it, but one that
// may leave it, or that is longer.
const heldIn = (at, length, whole, overflow) => (overflow || length > whole ? at : Math.min(Math.max(at, 0), whole - length));

/**
 * What the file is cut of the photo (cutOf), on another picture of it, turned as it is: the
 * preview, or the sharp raster of a part of it. The same block, as near as that picture's
 * whole pixels are: of the photo's own size the very numbers. Straightened it is turned about
 * the same point, which is on no whole pixel there. Worked out to a thousandth of a pixel
 * (steady): the same cut of a crop that is the same but for a rounding, as one that is
 * another is made anew. But for one that begins on half a pixel of the photo, where the
 * file's own cut goes one way or the other: this goes with it.
 * @param {object} geometry  the photo's
 * @param {object} o
 *   s1: the photo's own size { w, h }; the picture's, upright, where it is not known
 *   size: the picture's { w, h }
 *   whole: where all of the photo is on it, { x, y, width, height } in its px (a raster has
 *     only a part): the picture itself where it is not given
 * @returns {{ x, y, width, height }} px of the picture, for cutRotatedCrop
 */
export function pictureCutOf(geometry, { s1, size, whole = { x: 0, y: 0, width: size.w, height: size.h } }) {
  const frames = makeFrames(geometry, { s1: s1 ?? d4Dims(d4Invert(geometry.orient), size.w, size.h) });
  const cut = cutOf(frames, rasterize(frames, 1), geometry.overflow);
  const kx = whole.width / frames.s2.w;
  const ky = whole.height / frames.s2.h;
  const px = (length) => Math.max(1, Math.round(steady(length)));
  const [width, height] = [px(cut.width * kx), px(cut.height * ky)];
  if (geometry.angle) {
    return {
      x: steady(whole.x + (cut.x + cut.width / 2) * kx - width / 2),
      y: steady(whole.y + (cut.y + cut.height / 2) * ky - height / 2),
      width,
      height,
    };
  }
  return {
    x: heldIn(Math.round(steady(whole.x + cut.x * kx)), width, size.w, geometry.overflow),
    y: heldIn(Math.round(steady(whole.y + cut.y * ky)), height, size.h, geometry.overflow),
    width,
    height,
  };
}

// The adjustments drawn, by their slot in the pipeline, then by id: the order they are
// stored in says nothing.
const slotOf = ({ kind }) => (Object.hasOwn(ADJUSTMENT_KINDS, kind) ? ADJUSTMENT_KINDS[kind].slot : Infinity);
const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const adjustOf = (photo) => photo.adjustments.filter(({ enabled }) => enabled).sort((a, b) => slotOf(a) - slotOf(b) || byId(a, b));

// A group cut to its box is not drawn yet, and without its cut it would be another picture.
function refuseClips(nodes) {
  for (const node of nodes) {
    if (node.type === "group" && node.kind === "clip") throw new RangeError(`planDocument: "${node.id}" is a group cut to its box, which is not drawn yet`);
    if (Array.isArray(node.children)) refuseClips(node.children);
  }
}

// `item`, and where its node is in groups that are seen through, which (`within`, the
// outermost first): it is drawn on theirs (drawInGroups.js). An opaque group is only what is
// in it.
function inGroups(doc, item) {
  const within = groupsAround(doc, item.id);
  return within.length ? { ...item, within } : item;
}

// What is drawn of the artboard, in the order of its children: the photo (PHOTO, where it
// is); of a template's instance, what it has on the photo (under what is attached there,
// `onPhoto`) and what it puts on the artboard, where the instance is; what the user put on
// the artboard; and of a group what is in it, between a "begin" and an "end" where it is seen
// through and something in it is drawn. What is hidden is not drawn, and neither is what the
// save before the plan had nothing like (a node that is no text or picture, a camera's logo
// this photo's camera has none of), nor what the user moved wholly off the artboard (R2's
// question 8; what is attached to the photo, in planDocument): none of it is in the file. A
// template's element is drawn wherever it is. The photo is drawn whatever its `visible`
// says: nothing hides it (layerCommands).
const PHOTO = Symbol("photo");

function boardNodesOf(doc, photo, layout) {
  const onPhoto = [];
  const orderOf = (nodes) => {
    const order = [];
    for (const node of nodes) {
      if (node === photo) order.push(PHOTO);
      else if (!node.visible) continue;
      else if (node.type === "group") {
        const { id, opacity } = node;
        const drawn = orderOf(node.children);
        order.push(...(drawn.length && opacity < 100 ? [{ op: "begin", id, opacity }, ...drawn, { op: "end", id }] : drawn));
      } else if (node.type === "instance") {
        for (const part of layout.resolved[node.id] ?? []) {
          if (part.visible === false) continue;
          if (part.place) order.push({ op: "node", id: part.id, from: "element", node: part });
          else onPhoto.push({ id: part.id, from: "element", node: part });
        }
      } else if (isLayer(node) && layout.logos[node.id] !== null && !isOffBoard(layout, node.id)) {
        order.push(inGroups(doc, { op: "node", id: node.id, from: "placed", node }));
      }
    }
    return order;
  };
  const order = orderOf(doc.artboards[0].children);
  return { onPhoto, order };
}

/**
 * Plans the drawing of a document.
 * @param {object} doc  as normalizeDoc gives it, and validateDoc has nothing against
 * @param {object} layout  doc/layout.js's of it
 * @param {object} target  { kind: "export", native }, { kind: "thumbnail", maxEdge },
 *   { kind: "view", scale }, { kind: "view", width } or { kind: "layer", id, stage, region, maxEdge, tier }:
 *   an export, at the photo's own size where `native` (the slices: D5 of R3, whatever
 *   size the artboard is exported at, and whatever the layout was laid out at); a
 *   template's thumbnail (useFrameTool), at the photo's own size whatever the artboard's
 *   export scale says, drawn smaller where its long edge would be past `maxEdge` px, with
 *   nothing behind the subject unless env.depth says where the photo's depth is, as a
 *   JPEG of quality 82; what is seen of it (the stage, the split tool's picture): the
 *   export at the photo's own size times `scale`, field for field but the target and
 *   that nothing is encoded. A
 *   view's scale is the plan's, whatever picture it is drawn from and however large on
 *   screen: the one who draws it picks the picture (pickPicture.js). A view at a `width`
 *   (whole px, R5's C5b: the framed stage at the artboard's width on screen) is the export
 *   of the document saved at that width (Export size, a width), field for field but the
 *   target and that nothing is encoded: its lattice, or the photo's own where that width
 *   is as wide or wider. A layer alone: layerPlan, below
 * @param {object} env
 *   sources: { [sid]: { w, h, downsampled } } the size of the picture each photo is drawn
 *     from, and whether it is smaller than the file (useEditorImage); a photo without one
 *     has no size in the plan, and cannot be drawn on a canvas
 *   shrink: by how much it is drawn smaller than its export scale says, 1 where it is not
 *     (latticeOf's; saveDocument's, where a canvas cannot be that large); a thumbnail's
 *     is its own
 *   measure: a text's width, as resolveArtboard's env has it, by which what is attached to
 *     the photo and wholly off the artboard is left out (boardLayers.offBoardIds); without
 *     it, that is drawn, out of sight. blobs: the document's pixels. pictureSize: as
 *     resolveArtboard's env has it, by which a sticker attached to the photo is the
 *     shape it is drawn in there, as on the stage: its picture's, but handwriting's is
 *     its ink (boardLayers.quadOfLayer)
 *   depth: a thumbnail's only, where the photo has a depth field: { s1, toS1 }, the size
 *     of the photo the field is of and M(its px → the small picture's) (thumbnailDoc's
 *     thumbnailDepth); without it, what is behind the subject on a thumbnail is in front
 * @returns {object} DocPlan:
 *   target; size { w, h } in px, null where the photo's picture is not known
 *   fill { drawn, bg }: whether the background and the photo's style are drawn (margins, a
 *     ratio or a camera: canvasActive), and the background as composeArtboard takes it
 *   ops: the camera { op: "camera", spec, asset } where one is drawn, then the
 *     artboard's children in their order: the photo { op: "image", … } (imagePlan below),
 *     first where the document is sound (driver-order), and what is on the artboard
 *     { op: "node", id, from, node }, from "element" (a template's) or "placed". What is in
 *     a group that is seen through is between { op: "begin", id, opacity } and
 *     { op: "end", id }, a group in it too, and has `within` ([{ id, opacity }], the
 *     outermost group first); no other node has that key
 *   encode { format, quality }: the document's, DEFAULT_QUALITY where it says none; null for a
 *     view and a layer, which are not encoded
 *   layout: the one given, whose words, logos, colours and boxes the nodes are drawn with
 *     (drawables.js)
 *   exportScale: the artboard's export scale ({ mode, … }) as it is saved: the photo's own
 *     where a width or a long edge would make it as large or larger (savedScaleOf); shrink:
 *     env's, 1 where it is not given; need: what an executor needs
 */
export function planDocument(doc, layout, target, env = {}) {
  if (!TARGETS.has(target?.kind)) throw new RangeError(`planDocument: there is no target "${target?.kind}"`);
  if (target.kind === "layer") return layerPlan(doc, layout, target, env);
  const thumbnail = target.kind === "thumbnail";
  const view = target.kind === "view";
  // A view at a width (R5's C5b): the export of that width, as a save at it.
  const atWidth = view && target.width !== undefined;
  if (atWidth && target.scale !== undefined) {
    throw new RangeError(`planDocument: a view is drawn at a width or at a scale, not both (${JSON.stringify(target)})`);
  }
  if (atWidth && !(Number.isInteger(target.width) && target.width >= 1)) {
    throw new RangeError(`planDocument: a view is drawn at a width of whole px, 1 or more, not ${JSON.stringify(target.width)}`);
  }
  if (view && !atWidth && !(target.scale > 0 && Number.isFinite(target.scale))) {
    throw new RangeError(`planDocument: a view is drawn at a scale above 0, not ${JSON.stringify(target.scale)}`);
  }
  const [board] = doc.artboards;
  refuseClips(board.children);
  const photo = photoOf(doc);

  // The edit as the save before the plan has it (transition.state, savedEdit).
  const { normalizedCrop: _box, aspectKey: _key, customAspect: _custom, ...turns } = legacyFromGeometry(photo.geometry);
  const normalizedCrop = getNormalizedCrop({ ...turns, crop: photo.geometry.crop });
  const { pad, aspect } = board.size;
  const canvas = {
    pad: { ...pad },
    aspect: aspect && typeof aspect === "object" ? `${aspect.w}:${aspect.h}` : aspect,
    mockup: layout.camera ?? null,
  };
  const drawn = canvasActive(canvas);
  const asset = canvasMockupAsset(canvas);

  const picture = env.sources?.[photo.source.sid] ?? null;
  const s1 = picture?.w > 0 && picture?.h > 0 ? { w: picture.w, h: picture.h } : null;
  const frames = s1 && makeFrames(photo.geometry, { s1 });
  // Never larger than the photo's own size: the header, the artboard's row and the file go by this.
  const { scale: saved, pxPerR } = atWidth
    ? exportOf(doc, layout, s1, { asked: { mode: "width", px: target.width } })
    : exportOf(doc, layout, s1, { atOwn: !thumbnail && (view || !!target.native) });
  let shrink = (env.shrink ?? 1) * (view && !atWidth ? target.scale : 1);
  let lattice;
  if (thumbnail) {
    ({ lattice, shrink } = thumbnailLattice(frames, layout, { board, s1, photo, maxEdge: target.maxEdge }));
  } else {
    lattice = frames && latticeOf(frames, layout, { board, pxPerR, scale: saved, overflow: !!photo.geometry.overflow, shrink });
  }

  const { onPhoto, order } = boardNodesOf(doc, photo, layout);
  const away = new Set(frames && env.measure ? offBoardIds(doc, { frames, layout, measure: env.measure, blobs: env.blobs ?? null, pictureSize: env.pictureSize }) : []);
  const attached = shownLeaves(photo.children).filter(({ id }) => !away.has(id)).map((node) => inGroups(doc, { id: node.id, from: "attached", node }));
  const children = [...onPhoto, ...attached];
  // A thumbnail's photo is a small picture of what is seen, whose depth is the photo's
  // own: it is drawn where the env says where that is on the picture.
  const seenDepth = thumbnail ? env.depth ?? null : null;
  const behind = (!thumbnail || !!seenDepth) && children.some(({ node }) => node.occlusion && node.occlusion.z < 1);
  const adjust = adjustOf(photo);

  const image = imagePlan({ photo, turns, normalizedCrop, picture, s1, frames, lattice, drawn, adjust, children });
  if (behind) image.masks = { depth: { feather: featherOf(doc), ...(lattice && depthOf(image, drawn, seenDepth)) } };

  return {
    target,
    size: lattice?.size ?? null,
    fill: { drawn, bg: fillToLegacy(board.fill) },
    ops: [...(asset ? [{ op: "camera", spec: canvas.mockup, asset }] : []), ...order.map((item) => (item === PHOTO ? image : item))],
    encode: view ? null : thumbnail ? { format: "jpeg", quality: 82 } : { format: doc.encode?.format ?? null, quality: doc.encode?.quality ?? DEFAULT_QUALITY },
    layout,
    exportScale: thumbnail ? NATIVE : saved,
    shrink,
    need: {
      process: photo.process ?? PROCESS_VERSION,
      adjustments: adjust.map(({ kind, v }) => ({ kind, v })),
      masks: behind ? ["depth"] : [],
    },
  };
}

const NATIVE = Object.freeze({ mode: "native" });

/**
 * A layer alone (6.1): the photo's, the only one drawn alone yet (`id`, the photo's by
 * default). One op, its picture: no background, camera or nodes, nothing encoded.
 *   geometry    turned, mirrored, straightened and cut to the crop or to `region` (a crop
 *               box in its place, { cx, cy, w, h } in S2n), at the photo's own pixels, the
 *               long edge to `maxEdge` (4096): planRegion. Not graded
 *   before-lut  the same of the crop, `maxEdge` long (the LUT thumbnails' 280). Not graded
 *   plain       as it is seen, graded: cut of the turned picture of the photo `tier`
 *               ({ w, h }, transformedPreview's), the block the file has (pictureCutOf); drawn
 *               by cutting that picture, not through a matrix
 *   finished    (a camera's screen, the thumbnails) is not drawn alone yet
 * `size` is in the stage's px; `source.matrix` M(S1 → them), where the photo's pixels are
 * known; `source.cut` the plain cut, in px of `tier`.
 */
function layerPlan(doc, layout, target, env) {
  const photo = photoOf(doc);
  const id = target.id ?? photo.id;
  if (id !== photo.id) throw new RangeError(`planDocument: "${id}" is not the photo, the only layer drawn alone yet`);
  const { stage } = target;
  if (!LAYER_STAGES.includes(stage)) {
    throw new RangeError(`planDocument: a layer alone is drawn ${LAYER_STAGES.join(", ")}, not "${stage}"${stage === "finished" ? " (not yet)" : ""}`);
  }
  if (stage === "plain" && !(target.tier?.w > 0 && target.tier?.h > 0)) {
    throw new RangeError("planDocument: a plain layer is cut of a picture of the photo, turned: its { w, h } is the target's tier");
  }
  if (stage === "before-lut" && !(target.maxEdge > 0)) throw new RangeError("planDocument: a layer before its LUT is drawn `maxEdge` long");
  const { normalizedCrop: _box, aspectKey: _key, customAspect: _custom, ...turns } = legacyFromGeometry(photo.geometry);
  const normalizedCrop = getNormalizedCrop({ ...turns, crop: photo.geometry.crop });
  const picture = env.sources?.[photo.source.sid] ?? null;
  const s1 = picture?.w > 0 && picture?.h > 0 ? { w: picture.w, h: picture.h } : null;

  let drawn;
  if (stage === "plain") {
    const cut = pictureCutOf(photo.geometry, { s1, size: target.tier });
    const size = { w: cut.width, h: cut.height };
    drawn = { geometry: photo.geometry, size, scale: null, cut, matrix: s1 && plainMatrix(photo.geometry, s1, target.tier, cut), tooSmall: false };
  } else {
    const region = stage === "geometry" ? target.region ?? null : null;
    const maxEdge = stage === "geometry" ? target.maxEdge ?? REGION_MAX_EDGE : target.maxEdge;
    drawn = s1 ? { ...planRegion({ geometry: photo.geometry, region, s1, maxEdge }), cut: null } : null;
  }
  const size = drawn?.size ?? null;
  const adjust = stage === "plain" ? adjustOf(photo) : [];
  const { quarterTurns, flipX, flipY, freeAngle } = turns;
  const image = {
    op: "image",
    id: photo.id,
    source: {
      sid: photo.source.sid,
      tier: s1 ? (picture.downsampled ? "preview" : "full") : null,
      edit: { quarterTurns, flipX, flipY, freeAngle, normalizedCrop },
      cut: drawn?.cut ?? null,
      matrix: drawn?.matrix ?? null,
      exactBlit: false,
    },
    s1,
    geometry: drawn?.geometry ?? photo.geometry,
    place: size && { x: 0, y: 0, ...size },
    short: size && Math.min(size.w, size.h),
    k: drawn?.scale ?? null,
    toTarget: null,
    style: null,
    adjust,
    children: [],
    masks: null,
    tooSmall: !!drawn?.tooSmall,
  };
  return {
    target,
    size,
    fill: { drawn: false, bg: null },
    ops: [image],
    encode: null,
    layout,
    exportScale: NATIVE,
    shrink: 1,
    need: {
      process: photo.process ?? PROCESS_VERSION,
      adjustments: adjust.map(({ kind, v }) => ({ kind, v })),
      masks: [],
    },
  };
}

// M(S1 → the plain cut's px): the photo turned and mirrored onto the turned picture
// (`tier`, S2 at its own size), then cut as cutRotatedCrop cuts `cut` out of it: with an
// angle turned about the cut's centre, else from its whole-pixel corner.
function plainMatrix(geometry, s1, tier, cut) {
  const frames = makeFrames(geometry, { s1 });
  const onTier = affine.mul(affine.scale(tier.w / frames.s2.w, tier.h / frames.s2.h), frames.M("S1", "S2"));
  const w = Math.max(1, Math.round(cut.width));
  const h = Math.max(1, Math.round(cut.height));
  const cutting = frames.angle
    ? affine.mul(affine.translate(w / 2, h / 2), affine.rotateDeg(frames.angle), affine.translate(-(cut.x + cut.width / 2), -(cut.y + cut.height / 2)))
    : affine.translate(-Math.round(cut.x), -Math.round(cut.y));
  return affine.mul(cutting, onTier);
}

// The long edge of a layer drawn at its own pixels is capped: more is not found, only
// waited for (the sticker tool's subject).
export const REGION_MAX_EDGE = 4096;
// A side shorter than this holds nothing to find.
export const MIN_REGION_EDGE = 32;

/**
 * A part of the photo as a picture of its own, before anything is drawn: the crop box, or
 * a `region` in its place ({ cx, cy, w, h } in S2n), turned, mirrored and straightened as
 * it is on screen, never larger than the photo's own pixels and `maxEdge` long at most.
 * @returns {{ geometry, scale, size, matrix, tooSmall }} the geometry drawn (the region in
 *   place of the crop box); raster px per photo px, never above 1 (but for what rounding
 *   the raster's sides does to it, under half a pixel of each); the raster { w, h }, whole
 *   pixels; S1 px → raster px; whether a side is under MIN_REGION_EDGE. s1 is the photo's
 *   size { w, h }.
 */
export function planRegion({ geometry, region = null, s1, maxEdge = REGION_MAX_EDGE }) {
  const cut = region ? { ...geometry, crop: region } : geometry;
  const frames = makeFrames(cut, { s1 });
  const scale = Math.min(1, maxEdge / Math.max(frames.s3.w, frames.s3.h));
  const raster = rasterize(frames, scale);
  const { size } = raster;
  return {
    geometry: cut,
    scale,
    size,
    matrix: regionMatrix(frames, raster, scale),
    tooSmall: size.w < MIN_REGION_EDGE || size.h < MIN_REGION_EDGE,
  };
}

/** S1 px → a region's raster px, of its frames and rasterize(frames, scale). */
export function regionMatrix(frames, { size, photoMatrix, sharp }, scale) {
  if (scale === 1) {
    if (frames.angle || !sharp) return photoMatrix;
    // Not straightened, at its own size: whole numbers, so each pixel is copied
    // as it is, where photoMatrix puts the box's centre on half a pixel or less
    // and would resample all of it.
    return affine.mul(affine.translate(-sharp.extract.left, -sharp.extract.top), frames.M("S1", "S2"));
  }
  // Made smaller, the sides are rounded, and a box at the photo's edge that was
  // rounded up would end in a row of half-transparent pixels (8256 × 5504 comes
  // to 4096 × 2730.67). So each side is stretched by its own rounding, half a
  // pixel at most, and the box is the whole raster. Not both by the same: what
  // half a pixel is of a thin box's short side is many pixels of its long one.
  return affine.mul(
    affine.translate(size.w / 2, size.h / 2),
    affine.scale(size.w / (frames.s3.w * scale), size.h / (frames.s3.h * scale)),
    affine.translate(-size.w / 2, -size.h / 2),
    photoMatrix,
  );
}

// A thumbnail's whole pixels: latticeOf's, at the photo's own px to the R (under the
// camera's limit), and smaller where the long edge is past `maxEdge`.
function thumbnailLattice(frames, layout, { board, s1, photo, maxEdge = Infinity }) {
  if (!frames) return { lattice: null, shrink: 1 };
  const native = { ...board, export: { ...board.export, scale: NATIVE } };
  const pxPerR = nativeScale(photo.geometry, s1, layout.camera ?? null).pxPerR;
  const at = (shrink) => latticeOf(frames, layout, { board: native, pxPerR, scale: NATIVE, shrink });
  const whole = at(1);
  const long = Math.max(whole.size.w, whole.size.h);
  if (!(long > maxEdge)) return { lattice: whole, shrink: 1 };
  const shrink = maxEdge / long;
  return { lattice: at(shrink), shrink };
}

/**
 * The photo's op.
 *   source { sid, tier, edit, sharp, lattice, cut, matrix, exactBlit }: what it is drawn
 *     from ("full" its own pixels, "preview" a smaller picture of them, null not known), its
 *     turns, mirrors, angle and crop as renderContent takes them, and as the main process
 *     does (`sharp`); `lattice`, what the main process cuts of the file: null where it
 *     cannot cut this crop (out past the photo), else { expected }, its extract and bounds
 *     (sharpLattice) where the picture is the file's own pixels, null where they are not
 *     known; the cut in px of the turned picture, M(S1 → target px), and whether it is
 *     drawn pixel for pixel
 *   s1, geometry: the picture's size and the photo's geometry, which `frames` are made of
 *   place { x, y, w, h }: where it is on the target; short, its short edge there; k, the
 *     target's px per picture px; toTarget, M(S3 → target px) for what is on it
 *   style: how it is drawn on the background (corners, shadow), where that is drawn
 *   adjust: its adjustments that are on, by slot; children: what is drawn on it, a
 *     template's elements on the photo first, then what is attached to it, each
 *     { id, from, node } and, in a group that is seen through, `within` (planDocument);
 *     masks: { depth: { feather, matrix, clip, s1? } } where something is behind the
 *     subject (depthOf), else null: `matrix` the photo's own (source.matrix), `s1` a
 *     thumbnail's, of the photo the field is of
 */
function imagePlan({ photo, turns, normalizedCrop, picture, s1, frames, lattice, drawn, adjust, children }) {
  const tier = s1 ? (picture.downsampled ? "preview" : "full") : null;
  const { quarterTurns, flipX, flipY, freeAngle } = turns;
  const toTarget = lattice?.toTarget ?? null;
  const saved = frames && rasterize(frames, 1);
  return {
    op: "image",
    id: photo.id,
    source: {
      sid: photo.source.sid,
      tier,
      edit: { quarterTurns, flipX, flipY, freeAngle, normalizedCrop },
      sharp: { quarterTurns, freeAngle, flipX, flipY, crop: normalizedCrop },
      lattice: frames ? fileLattice(frames, saved, tier) : { expected: null },
      cut: lattice?.cut ?? null,
      matrix: toTarget && affine.mul(toTarget, frames.M("S1", "S3")),
      exactBlit: tier === "full" && lattice.k === 1 && !!saved.exactBlit,
    },
    s1,
    geometry: photo.geometry,
    place: lattice?.photo ?? null,
    short: lattice?.short ?? null,
    k: lattice?.k ?? null,
    toTarget,
    style: drawn ? photo.style : null,
    adjust,
    children,
    masks: null,
  };
}

// What the main process cuts of the photo's file (mainCutOf), for it to hold to; null where
// it does not cut it. `expected` is null where the picture is not the file's own pixels: the
// main process works them out of the file.
function fileLattice(frames, saved, tier) {
  const lattice = mainCutOf(frames, saved);
  if (!lattice) return null;
  const { extract, bounds } = lattice;
  return { expected: tier === "full" ? { extract: { ...extract }, bounds: { ...bounds } } : null };
}

// Where the photo's depth is on the target: where its pixels are, M(S1 → target px) the
// photo is drawn with (R4's C7: the save before the plan put it by the crop's corner,
// depthMatrixForOutput, up to 1.16 px off the lattice the pixels are on), on its
// box there, which the margins clip. A thumbnail's (`seen`, env.depth): the photo the
// field is of is `s1` ({ w, h }), `toS1` M(its px → the small picture's).
function depthOf({ place, source }, drawn, seen) {
  const clip = drawn ? { x: place.x, y: place.y, width: place.w, height: place.h } : null;
  if (!seen) return { matrix: source.matrix, clip };
  return { matrix: affine.mul(source.matrix, seen.toS1), clip, s1: seen.s1 };
}

/** The size a document is exported at, { w, h } px, of its photo's pixels `s1` (the
 *  rendition edited): latticeOf's. `native`: at the photo's own size, whatever the export's
 *  scale asks, which is as large as it is ever saved (the artboard's export sizes go no
 *  further). Null where it is not known (no pixels, an artboard that does not hug a photo). */
export function exportPixelsOf(doc, layout, s1, { native = false } = {}) {
  return (native ? ownLattice(doc, layout, s1) : latticeAt(doc, layout, s1, exportOf(doc, layout, s1)))?.size ?? null;
}

// latticeOf's of the document at `pxPerR` and `scale`, of the photo's pixels `s1`; null where
// it is not known (no pixels, an artboard that does not hug a photo), and for a photo that is
// not inside the size (latticeOf's own check), which is the save's to refuse, not a reason to
// stop drawing what asks for its size.
function latticeAt(doc, layout, s1, { pxPerR, scale }) {
  if (!(s1?.w > 0 && s1?.h > 0) || !layout?.photo || !pxPerR) return null;
  const photo = photoOf(doc);
  if (!photo?.geometry) return null;
  try {
    return latticeOf(makeFrames(photo.geometry, { s1 }), layout, { board: doc.artboards[0], pxPerR, scale });
  } catch {
    return null;
  }
}

// At the photo's own size, under the camera's limit.
const ownLattice = (doc, layout, s1) => latticeAt(doc, layout, s1, { pxPerR: s1 && layout?.size ? nativePxPerROf(doc, layout, s1) : null, scale: NATIVE });

/**
 * The export's scale as it is saved, and its px to the R, of the photo's pixels `s1` (the
 * rendition edited, or the picture saved from): { scale, pxPerR }. A width or a long edge in
 * px is the photo's own size, and drawn as that is, to the pixel, where it is not short of the
 * artboard's there (ownLattice), in whole pixels as the artboard's export sizes are held to it
 * (layers/exportSize); and where, a few pixels short, it would still put the photo in a box
 * larger than its own on the file, or the file larger on a side (R and whole pixels round
 * apart). In whole pixels too: a scale a hair over its own that draws the photo in the same
 * box is not larger. Else it is that many px. Where the pixels are not known, layout.js's, in
 * R (savedScaleOf, exportScaleOf). `atOwn`: the photo's own, whatever the export asks and
 * the layout has: a layout that knows the photo's pixels has the scale it was laid out at
 * (layout.js scaleOf), and the photo's own at that is the one ownLattice has. `asked`: a
 * scale in place of the document's (a view at a width, R5's C5b: { mode: "width", px }),
 * the photo's own where the own lattice is not known.
 */
function exportOf(doc, layout, s1, { atOwn = false, asked: given = null } = {}) {
  const native = () => ({ scale: NATIVE, pxPerR: nativePxPerROf(doc, layout, s1) });
  if (atOwn) return native();
  const asked = given ?? doc.artboards[0].export?.scale ?? NATIVE;
  const byPx = asked.mode === "width" || asked.mode === "long-edge";
  const own = byPx ? ownLattice(doc, layout, s1) : null;
  // A width asked for of a photo whose own lattice is not known (R5's C5b, a view at a
  // width): the photo's own, never what the document asks (savedInR reads its export).
  if (!own && given) return native();
  if (!own) return { scale: savedInR(doc, layout, s1), pxPerR: exportScaleOf(doc, layout, s1) };
  const atNative = native();
  const { w, h } = own.size;
  if (asked.px >= (asked.mode === "width" ? w : Math.max(w, h))) return atNative;
  const sized = { scale: asked, pxPerR: exportPxPerR(asked, layout.size, null) };
  const drawn = latticeAt(doc, layout, s1, sized);
  return drawn && (drawn.photo.w > own.photo.w || drawn.photo.h > own.photo.h || drawn.size.w > w || drawn.size.h > h) ? atNative : sized;
}

/** The width of the document's lattice at the photo's own size (ownLattice), of its pixels
 *  `s1`; null where it is not known. A view at this width or wider is that lattice (R5's C5b:
 *  the stage reuses its plan at the own size there). */
export const stageOwnWidthOf = (doc, layout, s1) => ownLattice(doc, layout, s1)?.size.w ?? null;

/** The export's scale as it is saved (exportOf): the photo's own where a width or a long edge
 *  would make it as large or larger. What the header, Overwrite and Edited go by. */
export const savedScaleOf = (doc, layout, s1) => exportOf(doc, layout, s1).scale;

/** The image op of a plan. */
export const imageOf = (plan) => plan.ops.find(({ op }) => op === "image");

/** What a plan draws over the background, but the photo itself, in the order it is drawn:
 *  { id, from, node } and `within` where it has one (planDocument), what is on the photo
 *  where the photo is. */
export const drawnNodes = (plan) => plan.ops.flatMap((op) => (op.op === "image" ? op.children : op.op === "node" ? [op] : []));

/** Their ids. */
export const drawOrder = (plan) => drawnNodes(plan).map(({ id }) => id);
