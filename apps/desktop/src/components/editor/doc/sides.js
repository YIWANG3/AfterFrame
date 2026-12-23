// A node on the other side: what is attached to the photo made one on the artboard, and what
// is on the artboard attached to the photo, where it is and looking as it does
// (docs/edit-document.md, 3.6 and 13.3). A group goes with all that is in it.
//
// Attached, a thing has a point of the photo and sizes against its width; on the artboard,
// pins to its edges and sizes in R. There the layout has a say in it as well: the words of a
// bound text, which logo a camera's is, and colours that go by what is behind it. On the
// photo nothing has, so it takes those with it as they are seen.
//
// `ctx` is the history's (editHistory.contextOf):
//   layout: resolveArtboard's of the document it is in, with its colours. What is attached to
//     the photo has no box in it, but its bound texts have their words
//   env: resolveArtboard's: a text's width, a picture's size and the camera's logo are asked
//     of it. While the photo is alone on the artboard it has the first alone (waitsForEnv)
//   blobs: the documents' pixels
//   crossings: how far behind the subject it was (crossings.js)

import { createImageLayer, createTextLayer } from "../../../../shared/editDocument.mjs";
import { affine } from "../../../../shared/editGeometry.mjs";
import { logoImage, logoNeed, naturalSize } from "./bindings";
import { nodeSize, pinsAt } from "./boxes";
import { boardOf, featherOf, isTaken, patchFeather, photoOf, setOcclusion } from "./commands";
import { kindOf } from "./layerCommands";
import { boundSidOf, pictureShapeOf, seenAspect } from "./layout";
import { withLaidOutWords } from "./legacyLayers";
import { childrenOf, leafIdsOf, leavesOf, placeIn, shownLeaves, withChildren } from "./nodeTree";
import { scaledNodeSizes } from "./nodeSizes";
import { isHandwriting, logoRefOfPicture, pictureFromLegacy } from "./pictures";

const isGroup = (node) => node.type === "group";
const isCameraLogo = (node) => node.source?.kind === "brand-logo";
const isLogo = (node) => isCameraLogo(node) || node.source?.kind === "personal-logo";

// ── Making it one of the other side ──────────────────────────────────────────

/**
 * A node, or a group with what is in it, as one of the other side: to "photo" or "board".
 * → { node, depths }: `depths`, [[id, z]], of what goes back onto the photo where it was
 * behind the subject, for the caller to have it there again or not (putConverted). Not of
 * what canConvert has a reason against.
 */
export function convertNode(node, to, ctx) {
  if (isGroup(node)) {
    const parts = node.children.map((child) => convertNode(child, to, ctx));
    return { node: { ...node, children: parts.map((part) => part.node) }, depths: parts.flatMap(({ depths }) => depths) };
  }
  if (to === "board") return { node: toBoard(node, ctx), depths: [] };
  const z = ctx.crossings.depthOf(node.id);
  return { node: toPhotoAt(node, whereIn(ctx.layout, node.id), ctx), depths: z == null ? [] : [[node.id, z]] };
}

// Where the layout has something on the artboard: its middle, and its width before it is turned.
function whereIn({ boxes }, id) {
  const { matrix } = boxes[id];
  const [x, y] = affine.apply(matrix, [0.5, 0.5]);
  return { center: { x, y }, width: Math.hypot(matrix[0], matrix[3]) };
}

function toBoard(node, ctx) {
  const { layout, env } = ctx;
  const { unit, toS1n } = layout.photo;
  const { anchor, occlusion: _occlusion, scale = 0, ...own } = cameraLogoAsSeen(node, ctx);
  // A text and a camera's logo would be given a colour there, for what is behind them.
  const keepsColour = node.type === "text" || isCameraLogo(own);
  const made = { ...own, ...scaledNodeSizes(own, unit), ...(keepsColour ? { autoColor: false } : null) };
  const width = scale * unit;
  const size = nodeSize({ ...withLaidOutWords(made, layout.texts), width }, { measure: env.measure, aspect: aspectOf(node, env) });
  const [x, y] = affine.apply(affine.invert(toS1n), [anchor.u, anchor.v]);
  const place = pinsAt({ x, y }, size, node.rotation, { x: 0, y: 0, ...layout.size });
  return node.type === "text" ? createTextLayer({ ...made, place }) : createImageLayer({ ...made, place, height: size.h });
}

// A logo's is the logo's, which `natural` is: attached, it is no other than it was drawn with.
const aspectOf = (node, env) => (node.type === "image" ? seenAspect(node, isLogo(node) ? node.natural : pictureShapeOf(node, env)) : undefined);

// On the artboard a camera's logo is the one this photo's camera has. One that was brought
// here from another camera's photo is a picture of its own from here on, or it would be
// another logo, or none.
function cameraLogoAsSeen(node, ctx) {
  if (!isCameraLogo(node) || !node.pixels || isThisCameras(node, ctx)) return node;
  const { tint: _tint, pixels, ...picture } = node;
  return { ...picture, source: pixels };
}

// Whether what a camera's logo is drawn of is the logo this photo's camera has. Marks of
// several brands are of one shape (Leica's, Xiaomi's and OnePlus's are round), so it is told
// by the picture too. Where that is a file (an edit opened again) or was drawn at another size
// there is nothing to hold it against, and it is where no other brand has a mark of that
// shape. Not told, it is none: a picture stays what it is.
function isThisCameras(node, { layout, env, blobs }) {
  const need = logoNeed(logoRefOfPicture(node), env, boundSidOf(node.source.bind, layout.driver, layout.sids));
  const image = logoImage(need, env);
  const own = naturalSize(image);
  if (!own || !(node.natural?.h > 0)) return false;
  const { w, h } = node.natural;
  const isOfShape = (aspect) => Math.abs(aspect - w / h) < SAME_SHAPE;
  if (!isOfShape(own.w / own.h)) return false;
  if (node.pixels.kind === "blob" && own.w === w && own.h === h) return blobs.get(node.pixels.sha1) === image.src;
  const others = [...env.registry.byId].filter(([id]) => id !== need.brandId).flatMap(([, { variants }]) => variants);
  return !others.some(({ aspect }) => isOfShape(aspect));
}
// A mark's shape is written down (logos.json) to the hundredth.
const SAME_SHAPE = 0.01;

/**
 * One on the artboard, no group, attached to the photo with its middle at `center` { x, y } of
 * the artboard and, of a picture, `width` across before it is turned, in R: convertNode's,
 * for one that is not where the layout has it any more. It has the words, the picture and the
 * colours it has in `ctx.layout`, and is in front of the subject.
 */
export function toPhotoAt(node, { center, width }, { layout, blobs }) {
  const { unit, toS1n } = layout.photo;
  const { place: _place, width: _width, height: _height, children: _children, autoColor: _auto, ...own } = node;
  const { src: colored, ...colors } = layout.colors?.[node.id] ?? {};
  const [u, v] = affine.apply(toS1n, [center.x, center.y]);
  const made = { ...own, ...scaledNodeSizes(own, 1 / unit), ...colors, anchor: { u, v }, occlusion: null };
  if (node.type === "text") return createTextLayer({ ...made, ...wordsOf(node, layout), autoColor: false });
  const logo = layout.logos[node.id];
  const src = colored ?? logo?.src;
  return createImageLayer({
    ...made,
    ...(logo ? { natural: logo.natural } : null),
    ...(isCameraLogo(node) && src ? { pixels: pictureFromLegacy({ stickerPath: src }, blobs).source } : null),
    scale: width / unit,
  });
}

// The words it says, as it last said them too: with nothing else on the artboard nothing is
// known of the photo's data, and those are read (layout.js boundTextOf). A text pasted from
// another photo's edit still has that one's there.
function wordsOf({ id, bind }, { texts }) {
  const text = bind ? texts[id] : undefined;
  return text === undefined ? null : { text, bind: { ...bind, resolved: text } };
}

// ── Whether it can be ────────────────────────────────────────────────────────

// Why something cannot be done to a layer, the one to say first where there are several.
const REFUSALS = ["none", "main", "instance", "camera", "element", "wash", "noPicture", "deep", "notLaidOut", "there", "noGroup"];

/** Of several reasons (null is none), the one to say; null where there is none. */
export const firstRefusal = (reasons) => REFUSALS.find((reason) => reasons.includes(reason)) ?? null;

/**
 * Why the node of this id cannot be one of the side `to`, "photo" or "board"; null where it can.
 *   "none": there is no such layer, or none that can be there (a picture with something on
 *   it, on the photo); "main": the photo or the artboard; "instance": a
 *   template's, "camera": one with a camera around the photo; "element": of a template;
 *   "wash", which covers what it is on; "noPicture": the camera's logo is not loaded, or it
 *   has none; "notLaidOut": where it is is not known; "there": it is on that side
 */
export function canConvert(doc, id, to, ctx) {
  const kind = kindOf(doc, id);
  if (!kind) return "none";
  if (kind === "artboard" || kind === "photo") return "main";
  if (kind === "element") return "element";
  const { node, side } = placeIn(doc, id);
  if (kind === "instance") return node.params.mockup ? "camera" : "instance";
  // A group with nothing in it can be there too.
  return firstRefusal([side === to ? "there" : null, ...leavesOf([node]).map((leaf) => refusalOf(leaf, side === to ? null : to, ctx.layout))]);
}

// `to` is null where it is there already: that it cannot be anywhere else is all there is to say.
function refusalOf(leaf, to, { photo, boxes, logos, colors }) {
  if (leaf.type === "shape") return "wash";
  if (leaf.type !== "text" && (leaf.type !== "image" || leaf.source?.kind === "source")) return "none";
  if (!to) return null;
  if (!photo) return "notLaidOut";
  if (to === "board") return null;
  // Only an agent's picture has something on it, and on the photo none can.
  if (leaf.children?.length) return "none";
  if (isCameraLogo(leaf)) {
    // One the layout knows nothing of (undefined) is as it is stored.
    const logo = logos[leaf.id];
    if (!(logo === undefined ? leaf.pixels : colors?.[leaf.id]?.src ?? logo?.src)) return "noPicture";
  }
  return boxes[leaf.id] ? null : "notLaidOut";
}

/** Whether one of these, in a group too, is attached to the photo and needs more of `ctx.env`
 *  to be put on the artboard than there is while the photo is alone on it. A camera's logo,
 *  always: the photo's EXIF and the logos. Without them it would be no camera's logo any
 *  more, and nothing would show it. A picture whose size `env` has not (`pictureSize`): it
 *  may be another by now than it was put there with, and it would be of another size. It is
 *  asked once: one that could not be loaded is as it is stored. */
export const waitsForEnv = (doc, ids, { env }) => leafIdsOf(doc, ids).some((id) => {
  const { node, side } = placeIn(doc, id) ?? {};
  if (side !== "photo" || node.type !== "image") return false;
  if (isLogo(node)) return isCameraLogo(node);
  return !isHandwriting(node) && !env.pictureSize?.(node.source);
});

// ── Where it goes ────────────────────────────────────────────────────────────

/** Where what is put on the photo goes, { parentId, above }: over all that is on it. `above`:
 *  the id of what is right under it there, null for nothing. */
export function placeOnPhoto(doc) {
  const { id, children } = photoOf(doc);
  return { parentId: id, above: children.at(-1)?.id ?? null };
}

/** Likewise what comes off the photo: right under the lowest of what the user put on the
 *  artboard that is shown, as it was under them on the photo; over all else where there is
 *  none. A template's instance and a wash are not the user's own here, and right over the
 *  photo is null. */
export function placeOnBoard(doc) {
  const { id, driver, children } = boardOf(doc);
  const isUsers = (node) => node.id !== driver && node.type !== "instance" && node.type !== "shape" && shownLeaves([node]).length > 0;
  const lowest = children.findIndex(isUsers);
  const under = lowest < 0 ? children.at(-1) : children[lowest - 1];
  return { parentId: id, above: under && under.id !== driver ? under.id : null };
}

/**
 * `doc` with a node of convertNode's in it, right over `above` in `parentId` (null: under all
 * that is there, on the artboard over the photo), and each of `depths` that far behind the
 * subject. What it was made of is not in `doc` any more: an id is only once in a document.
 */
export function putConverted(doc, node, { parentId, above }, depths = []) {
  const ids = idsIn(node);
  const taken = ids.find((id) => isTaken(doc, id));
  if (taken !== undefined) throw new RangeError(`Still in the document: ${taken}`);
  const siblings = childrenOf(doc, parentId);
  if (!siblings) throw new RangeError(`Nothing can be in ${parentId}`);
  const under = above ?? (parentId === boardOf(doc).id ? boardOf(doc).driver : null);
  const at = siblings.findIndex(({ id }) => id === under);
  if (at < 0 && under !== null) throw new RangeError(`Not in ${parentId}: ${under}`);
  let out = withChildren(doc, parentId, [...siblings.slice(0, at + 1), node, ...siblings.slice(at + 1)]);
  for (const [id, z] of depths) out = setOcclusion(out, id, z);
  return patchFeather(out, featherOf(out));
}

const idsIn = (node) => [node.id, ...(isGroup(node) ? node.children.flatMap(idsIn) : [])];
