// What drawing a document comes to (docs/edit-document.md, 6.1): its size, the background,
// the camera, the photo and how it is cut and graded, and every node drawn over it, in the
// order they are drawn, each where it goes. A pure function of the document, its layout and
// the sizes of the pictures it has; the executors (render/executors) draw it and
// saveDocument.js writes what they drew.
//
// Its whole pixels are latticeOf's rule "plan" (R2's C4). The rule "today", the numbers of
// the save before it (render/saveImage.js), is there for the tests that hold one to the
// other.

import { ADJUSTMENT_KINDS, PROCESS_VERSION } from "../../../../shared/editDocument.mjs";
import { affine, geometryFromLegacy, legacyFromGeometry, makeFrames, rasterize, sharpLattice } from "../../../../shared/editGeometry.mjs";
import { isLayer, isOffBoard } from "../doc/boardLayers";
import { featherOf, photoOf } from "../doc/commands";
import { fillToLegacy } from "../doc/legacy";
import { exportScaleOf, nativeScale } from "../doc/layout";
import { canvasActive, canvasMockupAsset, getNormalizedCrop, getOutputDimensions, resolveCanvasPad } from "../imageMath";
import { depthMatrixForOutput } from "./depthProjection";
import { mockupOutputScale } from "./mockupLayout";
import { contentRect } from "./renderContent";

const NO_PAD = { top: 0, right: 0, bottom: 0, left: 0 };
const EDGES = ["top", "right", "bottom", "left"];

// What is planned of a target that only a later step of the plan draws.
const LATER = {
  slice: "slices are planned from R3",
  view: "the preview is planned from R4",
  layer: "a layer alone is planned from R4",
};

/**
 * The whole pixels of the target and where the photo is on it.
 * @param {object} frames  makeFrames() of the photo, of the pixels it is drawn from
 * @param {object} layout  doc/layout.js's
 * @param {object} options
 *   rule: "plan" (latticePlan, below), or "today", the numbers of the save before the plan
 *     (saveImage.js): the crop cut to whole pixels, each of its four numbers rounded on its
 *     own; with margins the size is the content's (getContentDims, of steady lengths) and
 *     the margins rounded as one, times the camera's limit, while the photo is at a
 *     fraction of a pixel, from the cut
 *   "plan": board, the artboard; pxPerR, the export's px to the R (exportScaleOf); shrink,
 *     where it is drawn smaller than that (saveDocument's, under the canvas's limit), by
 *     how much: an export of a factor then, its width or long edge not held to the px asked
 *   "today": normalizedCrop, the crop by its corner (imageMath.getNormalizedCrop), or
 *     null; canvas: { pad, aspect, mockup } as today's state has them: whether the photo
 *     is in a larger output (canvasActive), and its margins where the layout has none
 * @returns {{ size, photo, k, cut, short, toTarget }} the target { w, h } and the photo's
 *   box on it { x, y, w, h }, both in its px; k, the photo's px on the target per px of
 *   it; cut, what is cut of the turned photo, in its px { x, y, width, height }, turned
 *   by the photo's angle about its centre (canvasHelpers.cutRotatedCrop); short, the
 *   photo's short edge on the target; toTarget, M(S3 → target px)
 */
export function latticeOf(frames, layout, options) {
  if (options.rule === "plan") return latticePlan(frames, layout, options);
  if (options.rule !== "today") throw new RangeError(`latticeOf: there is no rule "${options.rule}"`);
  const { normalizedCrop, canvas } = options;
  const { w: fullW, h: fullH } = frames.s2;
  const cut = contentRect(normalizedCrop, fullW, fullH);
  const short = Math.min(cut.width, cut.height);
  const today = (size, photo, k, onTarget) => ({
    size, photo, k, cut, short: onTarget,
    toTarget: affine.mul(affine.translate(photo.x, photo.y), affine.scale(k), affine.translate(-cut.x, -cut.y), frames.M("S3", "W")),
  });
  if (!canvasActive(canvas)) {
    return today({ w: cut.width, h: cut.height }, { x: 0, y: 0, w: cut.width, h: cut.height }, 1, short);
  }
  const pad = layout.pad ?? resolveCanvasPad({ ...canvas, pad: { ...NO_PAD, ...canvas.pad } }, cut.width, cut.height);
  const dims = getOutputDimensions({ width: fullW, height: fullH }, pad, normalizedCrop);
  const asset = canvasMockupAsset(canvas);
  const k = asset ? mockupOutputScale(asset, canvas.mockup, cut.width, cut.height) : 1;
  return today(
    { w: Math.max(1, Math.round(dims.width * k)), h: Math.max(1, Math.round(dims.height * k)) },
    { x: pad.left * short * k, y: pad.top * short * k, w: cut.width * k, h: cut.height * k },
    k,
    short * k,
  );
}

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
 * The rule "plan" (R2's plan, section 8; docs/edit-document.md 4.7): from the photo's own
 * whole pixels, an axis at a time, the same with a camera and without.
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
 * The photo is cut as the main process cuts it (sharpLattice), where the crop is inside it.
 */
function latticePlan(frames, layout, { board, pxPerR: asked, overflow = false, shrink = 1 }) {
  const scale = board.export?.scale ?? { mode: "native" };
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

// What a canvas cuts of the turned photo: where the crop is inside it, the pixels the main
// process cuts (sharpLattice: whole ones, a box that rounds past an edge moved back, and
// with an angle turned about the point that samples the same). Else the box on whole
// pixels, and without an angle moved back inside as the preview has it (previewCutRect),
// but a box an agent asks for out past the photo (`overflow`), which stays where it is.
function cutOf(frames, saved, overflow) {
  const { crop, angle, s2 } = frames;
  const { w, h } = saved.size;
  if (saved.sharp) {
    const { extract, centreS2 } = sharpLattice(frames);
    return angle
      ? { x: centreS2.x - w / 2, y: centreS2.y - h / 2, width: w, height: h }
      : { x: extract.left, y: extract.top, width: extract.width, height: extract.height };
  }
  if (angle) return { x: crop.cx - w / 2, y: crop.cy - h / 2, width: w, height: h };
  const inside = (at, length, whole) => (overflow || length > whole ? at : Math.min(Math.max(at, 0), whole - length));
  return {
    x: inside(Math.round(crop.cx - crop.w / 2), w, s2.w),
    y: inside(Math.round(crop.cy - crop.h / 2), h, s2.h),
    width: w,
    height: h,
  };
}

// The adjustments drawn, by their slot in the pipeline, then by id: the order they are
// stored in says nothing.
const slotOf = ({ kind }) => (Object.hasOwn(ADJUSTMENT_KINDS, kind) ? ADJUSTMENT_KINDS[kind].slot : Infinity);
const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const adjustOf = (photo) => photo.adjustments.filter(({ enabled }) => enabled).sort((a, b) => slotOf(a) - slotOf(b) || byId(a, b));

// No command makes a group yet (U3 does), and nothing draws one.
function refuseGroups(nodes) {
  for (const node of nodes) {
    if (node.type === "group") throw new RangeError(`planDocument: "${node.id}" is a group, which is not drawn yet`);
    if (Array.isArray(node.children)) refuseGroups(node.children);
  }
}

// What is drawn of the artboard, in the order of its children: the photo (PHOTO, where it
// is); of a template's instance, what it has on the photo (under what is attached there,
// `onPhoto`) and what it puts on the artboard, where the instance is; and what the user put
// on the artboard. What is hidden is not drawn, and neither is what today's save has
// nothing like (a node that is no text or picture, a camera's logo this photo's camera has
// none of), nor what the user moved wholly off the artboard (R2's question 8): none of it
// is in the file. A template's element is drawn wherever it is. The photo is drawn
// whatever its `visible` says: nothing hides it (layerCommands).
const PHOTO = Symbol("photo");

function boardNodesOf(board, photo, layout) {
  const onPhoto = [];
  const order = [];
  for (const node of board.children) {
    if (node === photo) order.push(PHOTO);
    else if (!node.visible) continue;
    else if (node.type === "instance") {
      for (const part of layout.resolved[node.id] ?? []) {
        if (part.visible === false) continue;
        if (part.place) order.push({ op: "node", id: part.id, from: "element", node: part });
        else onPhoto.push({ id: part.id, from: "element", node: part });
      }
    } else if (isLayer(node) && layout.logos[node.id] !== null && !isOffBoard(layout, node.id)) {
      order.push({ op: "node", id: node.id, from: "placed", node });
    }
  }
  return { onPhoto, order };
}

/**
 * Plans the drawing of a document.
 * @param {object} doc  as normalizeDoc gives it, and validateDoc has nothing against
 * @param {object} layout  doc/layout.js's of it
 * @param {object} target  { kind: "export" }, or { kind: "thumbnail", maxEdge }: a
 *   template's thumbnail (useFrameTool), at the photo's own size whatever the artboard's
 *   export scale says, drawn smaller where its long edge would be past `maxEdge` px, with
 *   nothing behind the subject (a thumbnail has no depth), as a JPEG of quality 82.
 *   "slice", "view" and "layer" are a later step's
 * @param {object} env
 *   sources: { [sid]: { w, h, downsampled } } the size of the picture each photo is drawn
 *     from, and whether it is smaller than the file (useEditorImage); a photo without one
 *     has no size in the plan, and cannot be drawn on a canvas
 *   rule: latticeOf's, "plan" where it is not given; "today" for the tests that hold the
 *     plan to the save before it
 *   shrink: by how much it is drawn smaller than its export scale says, 1 where it is not
 *     (latticeOf's; saveDocument's, where a canvas cannot be that large); a thumbnail's
 *     is its own
 * @returns {object} DocPlan:
 *   target; size { w, h } in px, null where the photo's picture is not known
 *   fill { drawn, bg }: whether the background and the photo's style are drawn (margins, a
 *     ratio or a camera: canvasActive), and the background as composeArtboard takes it
 *   ops: the camera { op: "camera", spec, asset } where one is drawn, then the
 *     artboard's children in their order: the photo { op: "image", … } (imagePlan below),
 *     first where the document is sound (driver-order), and what is on the artboard
 *     { op: "node", id, from, node }, from "element" (a template's) or "placed"
 *   encode { format, quality }: the document's, quality 92 where it says none
 *   layout: the one given, whose words, logos, colours and boxes the nodes are drawn with
 *     (drawables.js)
 *   exportScale: the artboard's export scale ({ mode, … }); shrink: env's, 1 where it is
 *     not given; need: what an executor needs
 */
export function planDocument(doc, layout, target, env = {}) {
  if (target?.kind !== "export" && target?.kind !== "thumbnail") {
    throw new RangeError(`planDocument: ${LATER[target?.kind] ?? `there is no target "${target?.kind}"`}`);
  }
  const thumbnail = target.kind === "thumbnail";
  const [board] = doc.artboards;
  refuseGroups(board.children);
  const photo = photoOf(doc);

  // The edit as the save before the plan has it (transition.state, savedEdit).
  const { normalizedCrop: _box, aspectKey: _key, customAspect: _custom, ...turns } = legacyFromGeometry(photo.geometry);
  const normalizedCrop = getNormalizedCrop({ crop: photo.geometry.crop, freeAngle: turns.freeAngle });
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
  const rule = env.rule ?? "plan";
  let shrink = env.shrink ?? 1;
  let lattice;
  if (thumbnail) {
    ({ lattice, shrink } = thumbnailLattice(frames, layout, { board, s1, photo, maxEdge: target.maxEdge }));
  } else {
    lattice = frames && (rule === "plan"
      ? latticeOf(frames, layout, { rule, board, pxPerR: exportScaleOf(doc, layout, s1), overflow: !!photo.geometry.overflow, shrink })
      : latticeOf(frames, layout, { rule, normalizedCrop, canvas }));
  }

  const { onPhoto, order } = boardNodesOf(board, photo, layout);
  const attached = photo.children.filter(({ visible }) => visible).map((node) => ({ id: node.id, from: "attached", node }));
  const children = [...onPhoto, ...attached];
  const behind = !thumbnail && children.some(({ node }) => node.occlusion && node.occlusion.z < 1);
  const adjust = adjustOf(photo);

  const image = imagePlan({ photo, turns, normalizedCrop, picture, s1, frames, lattice, drawn, adjust, children });
  if (behind) image.masks = { depth: { feather: featherOf(doc), ...(lattice && depthOnTarget(image, drawn)) } };

  return {
    target,
    size: lattice?.size ?? null,
    fill: { drawn, bg: fillToLegacy(board.fill) },
    ops: [...(asset ? [{ op: "camera", spec: canvas.mockup, asset }] : []), ...order.map((item) => (item === PHOTO ? image : item))],
    encode: thumbnail ? { format: "jpeg", quality: 82 } : { format: doc.encode?.format ?? null, quality: doc.encode?.quality ?? 92 },
    layout,
    exportScale: thumbnail ? NATIVE : board.export?.scale ?? { mode: "native" },
    shrink,
    need: {
      process: photo.process ?? PROCESS_VERSION,
      adjustments: adjust.map(({ kind, v }) => ({ kind, v })),
      masks: behind ? ["depth"] : [],
    },
  };
}

const NATIVE = Object.freeze({ mode: "native" });

// A thumbnail's whole pixels: latticeOf's, at the photo's own px to the R (under the
// camera's limit), and smaller where the long edge is past `maxEdge`.
function thumbnailLattice(frames, layout, { board, s1, photo, maxEdge = Infinity }) {
  if (!frames) return { lattice: null, shrink: 1 };
  const native = { ...board, export: { ...board.export, scale: NATIVE } };
  const pxPerR = nativeScale(photo.geometry, s1, layout.camera ?? null).pxPerR;
  const at = (shrink) => latticeOf(frames, layout, { rule: "plan", board: native, pxPerR, shrink });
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
 *     { id, from, node }; masks: { depth: { feather, matrix, clip } } where something is
 *     behind the subject (depthOnTarget), else null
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

// What the main process cuts of the photo's file (sharpLattice), as the picture says it
// does: a crop inside the photo, or a straightened photo not cropped (an agent's, its
// corners empty), which is the size of the photo all the same. Null for any other crop
// past the photo's edges (an agent's): the main process cuts that as it did before the
// plan. `expected` is null where the picture is not the file's own pixels: the main
// process works them out of the file.
function fileLattice(frames, saved, tier) {
  let lattice = saved.sharp;
  const { crop, s2 } = frames;
  const uncropped = [crop.cx - s2.w / 2, crop.cy - s2.h / 2, crop.w - s2.w, crop.h - s2.h].every((d) => Math.abs(d) < 1e-6);
  if (!lattice && frames.angle && uncropped) {
    const { extract, bounds } = sharpLattice(frames);
    if (extract.width === saved.size.w && extract.height === saved.size.h) lattice = { extract, bounds };
  }
  if (!lattice) return null;
  const { extract, bounds } = lattice;
  return { expected: tier === "full" ? { extract: { ...extract }, bounds: { ...bounds } } : null };
}

// Where the photo's depth is on the target: M(S1 → target px) of the photo's own pixels as
// they are turned, mirrored, straightened and cut, on its box there, which the margins
// clip. The frames are made of the edit as the save before the plan had it (saveImage.js):
// its crop by the corner, not rounded.
function depthOnTarget({ s1, place, source: { edit } }, drawn) {
  const { quarterTurns, flipX, flipY, freeAngle, normalizedCrop } = edit;
  const frames = makeFrames(geometryFromLegacy({ quarterTurns, flipX, flipY, freeAngle, normalizedCrop }), { s1 });
  const contentRect = { x: place.x, y: place.y, width: place.w, height: place.h };
  return { matrix: depthMatrixForOutput({ frames, contentRect }), clip: drawn ? contentRect : null };
}

/** The size a document is exported at, { w, h } px, of its photo's pixels `s1` (the
 *  rendition edited): latticeOf's. Null where it is not known (no pixels, an artboard that
 *  does not hug a photo). */
export function exportPixelsOf(doc, layout, s1) {
  if (!(s1?.w > 0 && s1?.h > 0) || !layout?.photo) return null;
  const [board] = doc.artboards;
  const photo = photoOf(doc);
  const pxPerR = exportScaleOf(doc, layout, s1);
  if (!photo?.geometry || !pxPerR) return null;
  try {
    return latticeOf(makeFrames(photo.geometry, { s1 }), layout, { rule: "plan", board, pxPerR }).size;
  } catch {
    // A photo that is not inside the size (latticeOf's own check) is the save's to refuse,
    // not a reason to stop drawing what asks for its size.
    return null;
  }
}

/** The image op of a plan. */
export const imageOf = (plan) => plan.ops.find(({ op }) => op === "image");

/** What a plan draws over the background, but the photo itself, in the order it is drawn:
 *  { id, from, node }, what is on the photo where the photo is. */
export const drawnNodes = (plan) => plan.ops.flatMap((op) => (op.op === "image" ? op.children : op.op === "node" ? [op] : []));

/** Their ids. */
export const drawOrder = (plan) => drawnNodes(plan).map(({ id }) => id);
