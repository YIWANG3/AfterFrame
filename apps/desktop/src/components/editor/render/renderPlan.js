// What drawing a document comes to (docs/edit-document.md, 6.1): its size, the background,
// the camera, the photo and how it is cut and graded, and every node drawn over it, in the
// order they are drawn, each where it goes. A pure function of the document, its layout and
// the sizes of the pictures it has; the executors (render/executors) draw it and
// saveDocument.js writes what they drew.
//
// Until the plan has whole pixels of its own (R2's C4) its numbers are those of the save
// before it (render/saveImage.js): latticeOf's rule "today".

import { ADJUSTMENT_KINDS, PROCESS_VERSION } from "../../../../shared/editDocument.mjs";
import { affine, geometryFromLegacy, legacyFromGeometry, makeFrames } from "../../../../shared/editGeometry.mjs";
import { isLayer } from "../doc/boardLayers";
import { featherOf, photoOf } from "../doc/commands";
import { fillToLegacy } from "../doc/legacy";
import { canvasActive, canvasMockupAsset, getNormalizedCrop, getOutputDimensions, resolveCanvasPad } from "../imageMath";
import { depthMatrixForOutput } from "./depthProjection";
import { mockupOutputScale } from "./mockupLayout";
import { contentRect } from "./renderContent";

const NO_PAD = { top: 0, right: 0, bottom: 0, left: 0 };

// What is planned of a target that only a later step of the plan draws.
const LATER = {
  thumbnail: "a template's thumbnail is planned from R2's C9",
  slice: "slices are planned from R3",
  view: "the preview is planned from R4",
  layer: "a layer alone is planned from R4",
};

/**
 * The whole pixels of the target and where the photo is on it.
 * @param {object} frames  makeFrames() of the photo, of the pixels it is drawn from
 * @param {object} layout  doc/layout.js's
 * @param {object} options
 *   rule: "today", the numbers of the save before the plan (saveImage.js): the crop cut to
 *     whole pixels, each of its four numbers rounded on its own; with margins the size is
 *     the content's (getContentDims, of steady lengths) and the margins rounded as one,
 *     times the camera's limit, while the photo is at a fraction of a pixel, from the cut
 *   normalizedCrop: the crop by its corner (imageMath.getNormalizedCrop), or null
 *   canvas: { pad, aspect, mockup } as today's state has them: whether the photo is in a
 *     larger output (canvasActive), and its margins where the layout has none
 * @returns {{ size, photo, k, cut, short }} the target { w, h } and the photo's box on it
 *   { x, y, w, h }, both in its px; k, the target's px per photo px; cut, the crop in px
 *   of the turned photo { x, y, width, height }; short, the cut's short edge on the target
 */
export function latticeOf(frames, layout, { rule, normalizedCrop, canvas }) {
  if (rule !== "today") throw new RangeError(`latticeOf: there is no rule "${rule}" yet`);
  const { w: fullW, h: fullH } = frames.s2;
  const cut = contentRect(normalizedCrop, fullW, fullH);
  const short = Math.min(cut.width, cut.height);
  if (!canvasActive(canvas)) {
    return { size: { w: cut.width, h: cut.height }, photo: { x: 0, y: 0, w: cut.width, h: cut.height }, k: 1, cut, short };
  }
  const pad = layout.pad ?? resolveCanvasPad({ ...canvas, pad: { ...NO_PAD, ...canvas.pad } }, cut.width, cut.height);
  const dims = getOutputDimensions({ width: fullW, height: fullH }, pad, normalizedCrop);
  const asset = canvasMockupAsset(canvas);
  const k = asset ? mockupOutputScale(asset, canvas.mockup, cut.width, cut.height) : 1;
  return {
    size: { w: Math.max(1, Math.round(dims.width * k)), h: Math.max(1, Math.round(dims.height * k)) },
    photo: { x: pad.left * short * k, y: pad.top * short * k, w: cut.width * k, h: cut.height * k },
    k,
    cut,
    short: short * k,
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
// none of). The photo is drawn whatever its `visible` says: nothing hides it (layerCommands).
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
    } else if (isLayer(node) && layout.logos[node.id] !== null) {
      order.push({ op: "node", id: node.id, from: "placed", node });
    }
  }
  return { onPhoto, order };
}

/**
 * Plans the drawing of a document.
 * @param {object} doc  as normalizeDoc gives it, and validateDoc has nothing against
 * @param {object} layout  doc/layout.js's of it
 * @param {object} target  { kind: "export" }; "thumbnail", "slice", "view" and "layer"
 *   are a later step's
 * @param {object} env
 *   sources: { [sid]: { w, h, downsampled } } the size of the picture each photo is drawn
 *     from, and whether it is smaller than the file (useEditorImage); a photo without one
 *     has no size in the plan, and cannot be drawn on a canvas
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
 *   exportScale: the artboard's export scale ({ mode, … }), need: what an executor needs
 */
export function planDocument(doc, layout, target, env = {}) {
  if (target?.kind !== "export") {
    throw new RangeError(`planDocument: ${LATER[target?.kind] ?? `there is no target "${target?.kind}"`}`);
  }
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
  const lattice = frames && latticeOf(frames, layout, { rule: "today", normalizedCrop, canvas });

  const { onPhoto, order } = boardNodesOf(board, photo, layout);
  const attached = photo.children.filter(({ visible }) => visible).map((node) => ({ id: node.id, from: "attached", node }));
  const children = [...onPhoto, ...attached];
  const behind = children.some(({ node }) => node.occlusion && node.occlusion.z < 1);
  const adjust = adjustOf(photo);

  const image = imagePlan({ photo, turns, normalizedCrop, picture, s1, frames, lattice, drawn, adjust, children });
  if (behind) image.masks = { depth: { feather: featherOf(doc), ...(lattice && depthOnTarget(image, drawn)) } };

  return {
    target,
    size: lattice?.size ?? null,
    fill: { drawn, bg: fillToLegacy(board.fill) },
    ops: [...(asset ? [{ op: "camera", spec: canvas.mockup, asset }] : []), ...order.map((item) => (item === PHOTO ? image : item))],
    encode: { format: doc.encode?.format ?? null, quality: doc.encode?.quality ?? 92 },
    layout,
    exportScale: board.export?.scale ?? { mode: "native" },
    need: {
      process: photo.process ?? PROCESS_VERSION,
      adjustments: adjust.map(({ kind, v }) => ({ kind, v })),
      masks: behind ? ["depth"] : [],
    },
  };
}

/**
 * The photo's op.
 *   source { sid, tier, edit, sharp, cut, matrix, exactBlit }: what it is drawn from
 *     ("full" its own pixels, "preview" a smaller picture of them, null not known), its
 *     turns, mirrors, angle and crop as renderContent takes them, and as the main process
 *     does (`sharp`); the cut in px of the turned picture, M(S1 → target px), and whether
 *     it is drawn pixel for pixel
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
  const toTarget = lattice && affine.mul(
    affine.translate(lattice.photo.x, lattice.photo.y),
    affine.scale(lattice.k),
    affine.translate(-lattice.cut.x, -lattice.cut.y),
    frames.M("S3", "W"),
  );
  return {
    op: "image",
    id: photo.id,
    source: {
      sid: photo.source.sid,
      tier,
      edit: { quarterTurns, flipX, flipY, freeAngle, normalizedCrop },
      sharp: { quarterTurns, freeAngle, flipX, flipY, crop: normalizedCrop },
      cut: lattice?.cut ?? null,
      matrix: toTarget && affine.mul(toTarget, frames.M("S1", "S3")),
      exactBlit: tier === "full" && !freeAngle && lattice.k === 1,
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

/** The image op of a plan. */
export const imageOf = (plan) => plan.ops.find(({ op }) => op === "image");

/** What a plan draws over the background, but the photo itself, in the order it is drawn:
 *  { id, from, node }, what is on the photo where the photo is. */
export const drawnNodes = (plan) => plan.ops.flatMap((op) => (op.op === "image" ? op.children : op.op === "node" ? [op] : []));

/** Their ids. */
export const drawOrder = (plan) => drawnNodes(plan).map(({ id }) => id);
