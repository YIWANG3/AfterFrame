// The layers drawn from pictures kept, one per node's content (R5's C2; the plan's 4.2 and
// 4.5). A node's picture is what layerRaster's rasterLayer makes of it, its shadows pressed
// under it: it depends on the node's content and the density it is drawn at, not on where
// the node is, how it is turned or how see-through it is. A node moved, turned or faded is
// placed again (beginLayer and finishLayer, the file's own calls on the target) and not
// drawn anew; it is drawn anew when what it shows changes.
//
// No React, and no DOM but the canvases it makes as the file's drawing makes them. The
// stage's layer canvas uses one from R5's C4; renderPreviewAt's layers (editorTestApi) use
// one of their own from C2.
//
// compose(ctx, nodes, view): the nodes ({ id, layer, within? }, drawablesOf's, in the order
// they are drawn) on ctx, for a target view.width × view.height px whose (0, 0) is at (view.x,
// view.y) of ctx's px (ctx without a transform of its own). Of the target, what is on ctx is
// `view.area` (ctx px; all of it by default): a node outside it is not drawn. What is not
// made yet is made, those seen first and then those near, as long as `budgetMs` lasts (the
// first whatever it takes); a node whose picture is not made yet is drawn from the one it
// had, stretched, and one that never had one is not drawn. `view.depth` ({ field, matrix,
// clip, placement, feather }: the depth field, its matrix from S1 to the target's px, the
// clip in the target's px, depthPlacement's, the feather) takes away what the photo's
// nearer parts hide of a node behind the subject, as canvas2d's paintLayers does, on a
// canvas the node's size.
//
// Keys (4.2): a node's content fields (TEXT_KEY, STICKER_KEY; a text's draft for its text),
// the density (the target's width, to 1/64 px) and a sticker's picture's generation. Not its
// place, turn, opacity, background, wash or id: two nodes with the same content share one
// picture. A picture of the density a node is drawn at, to that 1/64 px, is drawn as its
// own, as the file draws it (an unturned text on a whole px); one of another, stretched.
// What a node covers on ctx (what is culled by, and what a node behind the subject is drawn
// on) is its picture's box with its background as it has it now, worked out each compose.
//
// The stage's (R5's C4, the plan's 4.2): `view.hold` (true, or a Set of ids) makes nothing
// of what it names that has a picture from before of what it looks like now but for its size
// and density, drawn from that stretched (a wheel zoom, the window, a sticker with an
// outline or shadows resized: made once that has stopped; one whose words, colours or the
// like changed too is made);
// `view.panning`: the target
// is being moved (a pan), and an occluded picture made where it was at another part of a px
// is drawn moved by whole px, not made again; without it, it is made again where the target
// is now. stats().nodes[].box is where a node's block (a text's lines, a sticker's picture;
// not turned) was put on ctx, a wash's what it covers.
//
// Drafts (4.3, R5's C5): a text typed and not in the document yet (setDraft) is drawn for the
// node's words, made in the compose after it is set whatever the budget, and let go of once
// the document has it, or once a compose has no node of its text (R5's C7f). The picture of
// a draft another has taken the place of is let go of once nothing draws from it: one a key,
// the words typed are not kept a key at a time.
//
// The text typed in (R5's C5c): `view.editing`, its id (or null), is drawn in its look while
// it is typed in (editedLook.js: no shadow, glow or stroke; a nearly clear fill keeps its
// stroke), its draft too: a picture of its own, by its own key. Its picture of before is kept
// as any other is, and drawn again, none made, once it is no longer typed in with its words
// as they were.
//
// Past the cap (R5's C6, `pieces`): a node whose picture at the target's density is past
// maxSide or maxPixels is drawn as a piece of the view, not as the whole at a density it fits
// at, stretched. The piece is what of its glyph canvas at the target's density falls on what
// is on ctx and a margin about it (NEAR, less where that is past maxPixels), its glow and
// shadows under it from its stand-in. The stand-in, one per content, is the whole node made
// small (STAND_IN_EDGE, STAND_IN_PIXELS), laid out to scale (layerRaster's layout "exact"):
// drawn, stretched, where no piece is (a pan past the margin, a drag, the first sight in a
// gesture). A piece is made once what it needs has stood still RESIZE_SETTLE_MS by
// `view.now` (stats().stillIn: how long until then); a draft's at once. A node whose glow
// or shadows are too sharp to come from the stand-in (blurOf under SHARP_BLUR_PX at its
// density: a hard shadow) has them pressed for each piece (pressUnder).
//
// Groups: what is in a group that is seen through (a node's `within`, drawInGroups.js) is
// drawn on a canvas of the group's, and that on ctx at the group's opacity. The outermost
// group's is kept, with what it was composed of (openGroup's key: the picture each thing in
// it is drawn from, its fields, where it is from the first of them, the groups in it) and
// drawn again while that is the same: the group's own opacity, and where the whole of it is,
// only put it elsewhere. It holds all that is drawn of what is in it, past ctx too, so that
// what is dragged onto ctx with it is there. The whole moved by a part of a px, it is drawn
// moved by whole px while it goes on, and composed once where it is when it has stood still
// RESIZE_SETTLE_MS (stats().stillIn, as a piece's). These canvases are not of what is kept
// (maxBytes): one a group, let go of once a compose has nothing of the group.
//
// Shapes: a wash and a shape (drawShape.js) are drawn as they are at each compose, sharp at
// any density, and only what of one is behind the subject is kept.

import { LAYER_SIZE_FIELDS, isWash } from "../../../../shared/editDocument.mjs";
import { affine } from "../../../../shared/editGeometry.mjs";
import { MAX_CANVAS_EDGE, MAX_CANVAS_PIXELS, releaseCanvasImage, scratchCanvasWith, scrimCoverageRect } from "./canvasHelpers";
import { blurOf, pressEffects, pressedBox } from "./layerShadows";
import { LAYER_CACHE_BYTES, RESIZE_SETTLE_MS, layerCacheBytesOf } from "./stageLattice";
import { pieceWithin } from "./stageWindow";
import { buildDepthOcclusion, occludeOn } from "./depthProjection";
import { drawInGroups } from "./drawInGroups";
import { drawShape, shapeReach } from "./drawShape";
import { editedLook } from "./editedLook";
import { isMinted } from "./editedPicture";
import { fontLoaded } from "../fontFaces";
import { layerSize } from "../layerSizeFields";
import { applyTextCase, fontWeightOf } from "../textState";
import {
  beginLayer, drawWash, finishLayer, layerBox, measureText, pictureBox, pictureOf, rasterLayer, setTextHead, shadowsOf, textBackgroundBox,
} from "./layerRaster";

const SHADOW = ["shadow", "shadowX", "shadowY", "shadowBlur", "shadowColor", "shadowOpacity"];
const GLOW = ["glow", "glowColor", "glowOpacity", "glowBlur", "glowIntensity"];

/** What a text's picture is made from: rasterLayer reads these of it and nothing else. */
export const TEXT_KEY = [
  "type", "text", "textCase", "fontFamily", "fontSize", "fontWeight", "bold", "italic", "tracking", "lineHeight", "align",
  "fillEnabled", "fillMode", "fillColor", "fillOpacity", "gradientFrom", "gradientFromOpacity", "gradientTo", "gradientToOpacity", "gradientAngle",
  "strokeEnabled", "strokeWidth", "strokeColor", "strokeMode", "strokeGradFrom", "strokeGradFromOpacity", "strokeGradTo",
  "strokeGradToOpacity", "strokeGradAngle", "underline", "strikethrough", ...SHADOW, ...GLOW,
];
/** What a sticker's picture is made from, besides the picture itself (its generation). */
export const STICKER_KEY = ["type", "src", "scale", "outlineWidth", "outlineColor", "outlineOpacity", ...SHADOW, ...GLOW];

// The density a node is drawn at: the target's width, to 1/64 px.
const densityOf = (W) => Math.round(W * 64) / 64;
const bytesOf = (canvas) => (canvas ? canvas.width * canvas.height * 4 : 0);
// Px about the area seen a node not seen is still made in when there is time (for a pan),
// as long as what is kept has room for it with what is seen.
const NEAR = 256;
const near = (v) => Math.round(v * 1e6) / 1e6;
// A node's sizes can end in another digit once it is put on the photo or taken off it: it is
// the same content, and a picture made again can come out filtered otherwise.
const steady = (v) => (typeof v === "number" ? Math.round(v * 1e9) / 1e9 : v);
// Past the cap (R5's C6): a stand-in's most, a side and in all (two canvases of half that with
// glow or shadows: what is drawn in motion, and those alone); and the narrowest blur, px at
// the stand-in's density, its glow and shadows are drawn from it with. The margins a piece is
// made with about what is on ctx are stageWindow.js's (VIEW_MARGINS, pieceWithin).
export const STAND_IN_EDGE = 4096;
export const STAND_IN_PIXELS = 4e6;
export const SHARP_BLUR_PX = 2;
const areaOfRect = (r) => (r ? r.width * r.height : 0);
// Whether rect `b` is in rect `a` (both whole px of one canvas).
const inside = (a, b) => b.x >= a.x && b.y >= a.y && b.x + b.width <= a.x + a.width && b.y + b.height <= a.y + a.height;
const samePlace = ([ax, ay], [bx, by]) => near(ax - bx) === 0 && near(ay - by) === 0;
const sameRect = (a, b) => a === b || (!!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height);

const union = (a, b) => {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
};
// How far apart two boxes are, 0 where they meet.
const apart = (box, area) => Math.max(0, area.x - (box.x + box.width), box.x - (area.x + area.width))
  + Math.max(0, area.y - (box.y + box.height), box.y - (area.y + area.height));
// A box of a node's own px (before it is turned, about its place) on ctx: the box round it.
function onCtx(rect, at, rotation) {
  const m = affine.mul(affine.translate(at[0], at[1]), affine.rotateDeg(rotation || 0));
  const { x, y, w, h } = affine.bbox(affine.quad(m, { x: rect.x, y: rect.y, w: rect.width, h: rect.height }));
  return { x, y, width: w, height: h };
}
// The same, of a box drawn `k` times as large, a px more each way (an unturned text is put
// on a whole px; a background drawn at one size from a measure at another is near it).
const onCtxAt = (rect, k, at, rotation) => onCtx({ x: rect.x * k - 1, y: rect.y * k - 1, width: rect.width * k + 2, height: rect.height * k + 2 }, at, rotation);
// What a node's picture grows with: a text's font size, a sticker's scale (each of the
// target's width).
const sizeOf = (layer) => (layer.type === "image" ? layer.scale ?? 0.4 : layer.fontSize) || 1;
// How much larger a picture (an entry: made at `W` of a node `size` large) is drawn of a
// node `layer` on a target `width` wide: 1 where it is of the same density (to 1/64 px, as
// its key has it) and size; else the two together (a sticker resized drawn from the
// picture of before it was: 乙6).
function stretchFor(entry, layer, width) {
  const k = sizeOf(layer) / entry.size;
  if (near(k) === 1 && densityOf(width) === densityOf(entry.W)) return 1;
  return k * (width / entry.W);
}
// A box moved by (dx, dy).
const moved = (box, dx, dy) => box && { x: box.x + dx, y: box.y + dy, width: box.width, height: box.height };
/** What a text's face is checked by (isLoaded's, fontFaces' fontLoaded's arguments): the
 *  string drawn, and its weight, style and family. */
export function textFace(layer) {
  const weight = fontWeightOf(layer);
  return { text: applyTextCase(layer.text, layer.textCase) || " ", options: { weight, italic: !!layer.italic, family: layer.fontFamily } };
}

/**
 * @param {object} [options]
 *   pictures: Map path → picture (the stickers'), read at each compose
 *   budgetMs: how long a compose makes pictures for (one is made whatever it takes);
 *     Infinity for all of them
 *   maxBytes: what the pictures kept may hold where what is on ctx (`view.area`) is up to
 *     16 MP; past that as much more as it is larger, up to 24 MP (stageLattice's
 *     layerCacheBytesOf, R5's C6d: the stage's layer canvas past 16 MP of viewport). Past it
 *     those used least lately go; where the nodes seen need more, those furthest from the
 *     middle of what is seen are made at half the density (stats().overBudget). 96 MiB
 *     (LAYER_CACHE_BYTES; R5's plan, risk 19): at 128 MB the cache full and the stage's
 *     layer canvas (19.6 MB at 1440 × 893, DPR 2) came to more than G13 allows over C0 (128
 *     MB) zoomed in 16 times; M2's 20 times (62.2 MB) fits
 *   maxSide, maxPixels: a node's picture longer or larger than this is made at the density
 *     it fits at (4.2's 上限) and drawn stretched
 *   isLoaded(text, { weight, italic, family }): whether a text's face has loaded
 *     (fontFaces' fontLoaded); a picture made before it had is made again at
 *     fontsLoaded() once it has
 *   now: the clock of the budget
 *   pieces: a node past maxSide or maxPixels drawn as a piece of the view over its stand-in
 *     (R5's C6, above), not the whole at the density it fits at, stretched; the stage's
 *   counts: what it has done so far is added up in, for a test (testHooks' layerCounts); not
 *     counted without
 */
export function createLayerCompositor({
  pictures = new Map(), budgetMs = 6, maxBytes = LAYER_CACHE_BYTES, maxSide = MAX_CANVAS_EDGE, maxPixels = MAX_CANVAS_PIXELS,
  isLoaded = fontLoaded, now = () => performance.now(), pieces = false, counts = null,
} = {}) {
  const kept = new Map(); // key → entry, used least lately first
  // Entries out of `kept` (made before their face had loaded) still drawn from until a node
  // has its own again; their bytes counted until they are let go of.
  const retired = new Set();
  const lastOf = new Map(); // node id → the picture it was last drawn from
  const occludedOf = new Map(); // node id → its occluded picture last drawn
  // Node id → what hid it behind the subject at the last compose (hiddenBy), whether or not
  // any of it fell on the target: occlusionOf's (R5's C4b).
  const hidOf = new Map();
  const caps = new Map(); // a node's key → the density its picture fits at (maxSide, maxPixels)
  // Past the cap (R5's C6). A node's key → its geometry at that density (cutOf), drawn as
  // a piece; node id → its piece last made; node id → what its piece's still rule last saw.
  const cuts = new Map();
  const pieceOf = new Map();
  const stillOf = new Map();
  // Where the target last was on ctx, and when it last moved there at the same size.
  let lastView = null;
  let movedAt = -Infinity;
  // Group id → its canvas (groupCanvas), and of an outermost one what it was composed of.
  const groupOf = new Map();
  // Sticker path → generation, of a path that has a number (pathIds) only.
  const generations = new Map();
  // Sticker path → a number of its own, what the keys have of it: a handwriting's path is a
  // data: URL of its PNG, megabytes, written into a key at each compose otherwise. A number
  // is never given twice (`pathCount`): a path let go of while pictures made of it are kept
  // (a recolour's before, at compose) is another's never, nor are they drawn for it again.
  const pathIds = new Map();
  let pathCount = 0;
  const drafts = new Map(); // node id → { text, from }: the text typed (setDraft)
  const draftKeys = new Map(); // node id → the key of the picture last made of its draft
  const fields = new WeakMap(); // depth field → a number of its own
  let fieldCount = 0;
  let measuring = null;
  let bytes = 0, serials = 0;
  // Of the last compose (stats'); as if none, once everything is let go of.
  const noneComposed = () => ({ settled: true, overBudget: false, nodes: [], waiting: [], queued: 0, stillIn: 0, margin: null });
  let last = noneComposed();
  // Whether this compose drew an occluded picture made where the target was at another part
  // of a px (a pan going on): not settled.
  let offPhase = false;
  let releasing = null;

  // A picture made; `kind`, one of those counted apart (a piece, a stand-in).
  function counted(kind = null) {
    if (!counts) return;
    counts.rasters += 1;
    if (kind) counts[kind] += 1;
  }

  // ── What is kept ──────────────────────────────────────────────────────────

  function letGo(entry) {
    if (entry.released) return;
    entry.released = true;
    const canvases = entry.occluded ? [entry.canvas] : [entry.raster.picture, entry.raster.below, entry.raster.effects];
    for (const canvas of canvases) if (canvas) releaseCanvasImage(canvas);
  }
  function forget(key) {
    const entry = kept.get(key);
    if (!entry) return;
    kept.delete(key);
    bytes -= entry.bytes;
    letGo(entry);
  }
  function keep(key, entry) {
    kept.set(key, entry);
    bytes += entry.bytes;
    return entry;
  }
  function drop(entry) {
    retired.delete(entry);
    bytes -= entry.bytes;
    letGo(entry);
  }
  function touch(key) {
    const entry = kept.get(key);
    if (!entry) return null;
    kept.delete(key);
    kept.set(key, entry);
    return entry;
  }
  function releaseAll() {
    for (const key of [...kept.keys()]) forget(key);
    for (const entry of [...retired]) drop(entry);
    lastOf.clear();
    occludedOf.clear();
    hidOf.clear();
    caps.clear();
    cuts.clear();
    pieceOf.clear();
    stillOf.clear();
    for (const id of [...groupOf.keys()]) dropGroup(id);
    lastView = null;
    movedAt = -Infinity;
    // No path kept once the editor is closed (the compositor lives as long as the page):
    // their numbers, generations, and the paths the last compose waited for.
    pathIds.clear();
    generations.clear();
    last = noneComposed();
    draftKeys.clear();
    if (measuring) releaseCanvasImage(measuring.canvas);
    measuring = null;
  }
  function cancelRelease() {
    if (releasing === null) return;
    clearTimeout(releasing);
    releasing = null;
  }

  // ── Keys ──────────────────────────────────────────────────────────────────

  function pathId(path) {
    if (path == null) return null;
    if (!pathIds.has(path)) pathIds.set(path, ++pathCount);
    return pathIds.get(path);
  }
  // A node's content fields, its picture's `src` by its number; `but` left out.
  function contentOf(layer, but = null) {
    const fields = layer.type === "image" ? STICKER_KEY : TEXT_KEY;
    return fields.map((field) => (field === but ? 0 : field === "src" ? pathId(layer.src) : steady(layer[field]) ?? null));
  }
  const generationOf = (layer) => (layer.type === "image" ? generations.get(layer.src) ?? 0 : 0);
  function keyOf(layer, W) {
    return JSON.stringify([contentOf(layer), densityOf(W), generationOf(layer)]);
  }
  // A stand-in's (R5's C6): its content, at whatever density it was made.
  function standInKeyOf(layer) {
    return JSON.stringify(["standIn", contentOf(layer), generationOf(layer)]);
  }
  // What a node looks like but for its size (a text's font size, a sticker's scale) and the
  // density: what a picture held is drawn stretched for (a resize, a zoom), and not for more.
  function lookOf(layer) {
    return JSON.stringify([contentOf(layer, layer.type === "image" ? "scale" : "fontSize"), generationOf(layer)]);
  }
  // The same of one scaled with its stroke, shadows and glow (several, or a group, by one box):
  // each of those as so much of its size, for they are stretched with it in the picture held.
  function scaledLookOf(layer) {
    const fields = (LAYER_SIZE_FIELDS[layer.type] ?? []).filter((field) => field !== "fontSize");
    const size = layer.type === "image" ? layer.scale : layer.fontSize;
    const without = { ...layer, ...Object.fromEntries(fields.map((field) => [field, 0])) };
    return { look: lookOf(without), parts: fields.map((field) => layerSize(layer, field) / size) };
  }
  const isScaledLook = (a, b) => a.look === b.look && a.parts.every((part, i) => Math.abs(part - b.parts[i]) <= 1e-6);
  function fieldId(field) {
    if (!fields.has(field)) fields.set(field, ++fieldCount);
    return fields.get(field);
  }
  // An occluded picture's (4.5): what it is a picture of (the node's picture, by the number
  // it was made with: one made again, or one of before drawn stretched, is another; or a
  // wash or a shape), all the node's fields but its id (its place, turn, opacity, background), the
  // target's size and the depth that hides it. Not where the target is on ctx: a pan by whole
  // px is drawn from it, made again never (the plan's 4.5; its 180 #12, e2e 184 here, and
  // 131 hold occlusionBuilds over a pan), moved by the pan (drawOccluded); one by a part of
  // a px is too while it goes on, and made again once it is over (occludedAt).
  function occludedKeyOf(of, layer, view) {
    const { id: _id, src, ...placed } = layer;
    const { depth } = view;
    return JSON.stringify(["occluded", of, placed, pathId(src), view.width, view.height, fieldId(depth.field), depth.feather ?? 0,
      depth.matrix.slice(0, 6).map(near), depth.clip ?? null, depth.placement?.slice(0, 6).map(near) ?? null]);
  }

  // ── Measuring ─────────────────────────────────────────────────────────────

  // What rasterLayer takes of the target, without the target: a text measured on a canvas
  // of the compositor's, set as beginLayer sets the target.
  function headOf(layer, W) {
    if (layer.type === "image") return {};
    measuring ??= { canvas: document.createElement("canvas") };
    const ctx = measuring.canvas.getContext("2d");
    const { fontSize, letterSpacing } = setTextHead(ctx, layer, W);
    return { font: ctx.font, letterSpacing, measured: measureText(ctx, layer, fontSize) };
  }
  // A text with its draft (setDraft) for its words: moved across by `from.dx` (a fraction of
  // the target's width), where the layout will put it with those words (one pinned to an edge
  // across keeps that edge: 4.3, grown from it as the editor grows), else where it is.
  function drafted(layer, { text, from }) {
    const typed = { ...layer, text };
    return from?.dx ? { ...typed, x: layer.x + from.dx } : typed;
  }
  // Where a node draws about its place at W: its picture's box, and a text's background as
  // the node has it now (`measured`, its text's at W). The background is not of the picture
  // nor in its key: a picture is shared by nodes of other backgrounds, and kept over a
  // change of one.
  function reachOf(layer, W, extent, measured) {
    const bg = measured ? textBackgroundBox(layer, layer.fontSize * (W / 1920), measured) : null;
    return bg ? union(extent, bg) : extent;
  }
  function loaded(face) {
    try {
      return !!isLoaded(face.text, face.options);
    } catch {
      return false;
    }
  }
  // A text's face (textFace) where it has not loaded: what it is measured and drawn in now is
  // the face standing in for it. Null where it has, and for a sticker.
  function faceToCome(layer) {
    const face = layer.type === "text" ? textFace(layer) : null;
    return face && !loaded(face) ? face : null;
  }

  // ── compose ───────────────────────────────────────────────────────────────

  function compose(ctx, nodes, given) {
    cancelRelease();
    const start = now();
    offPhase = false;
    const attrs = ctx.getContextAttributes?.();
    // `now`: the still rule's clock (R5's C6), the caller's, so that a timer it sets from
    // stillIn counts from the same instant; the budget's, `now()`, otherwise.
    const view = { x: 0, y: 0, depth: null, now: start, ...given, attrs };
    // The target moved on ctx at the same size (a pan): when, for the still rule.
    if (lastView && lastView.width === view.width && (lastView.x !== view.x || lastView.y !== view.y)) movedAt = view.now;
    lastView = { x: view.x, y: view.y, width: view.width };
    const moving = view.now - movedAt < RESIZE_SETTLE_MS;
    let stillIn = 0;
    const area = given.area ?? { x: view.x, y: view.y, width: view.width, height: view.height };
    // What may be kept: maxBytes, more past 16 MP of what is on ctx (R5's C6d).
    const budget = layerCacheBytesOf(areaOfRect(area), maxBytes);
    const middle = { x: area.x + area.width / 2, y: area.y + area.height / 2, width: 0, height: 0 };
    const behind = (layer) => !!view.depth && layer.z != null && layer.z < 1;
    const holds = given.hold === true ? () => true : given.hold ? (id) => given.hold.has(id) : () => false;
    // Held: one that has a picture from before, of what it looks like now but for its size, or
    // scaled with all it has, is drawn from that, none made.
    const held = (item) => {
      if (!holds(item.id)) return false;
      const had = lastOf.get(item.id);
      return !!had && !had.released && (had.look === lookOf(item.layer) || isScaledLook(had.scaledLook, scaledLookOf(item.layer)));
    };
    // A draft the document has caught up with is let go of (4.3): drawn from the plan. So is
    // one whose text is drawn no more (taken out, hidden): the editor it was typed in went
    // with it, and one put up again as it comes back holds the document's words (R5's C7f).
    for (const { id, layer } of nodes) if (drafts.get(id)?.text === layer.text) drafts.delete(id);
    if (drafts.size) {
      const shown = new Set(nodes.map(({ id }) => id));
      for (const id of [...drafts.keys()]) if (!shown.has(id)) drafts.delete(id);
    }
    // A handwriting's path the pictures no longer have, let go of: its number and generation
    // (useStickerImageCache lets go of a data: URL no layer has, a recolour's before; each a
    // PNG of megabytes, one at each step of a colour picker's drag). A node of it now waits
    // for its picture, and is given a new number once it has come (an undo to it: made
    // again, as it is when its picture comes again). A file's path is kept, as the pictures
    // keep it: it is short, and shared by layers.
    for (const path of pathIds.keys()) {
      if (isMinted(path) && !pictures.has(path)) {
        pathIds.delete(path);
        generations.delete(path);
      }
    }

    const waiting = [];
    const items = nodes.map(({ id, layer: given, within }) => {
      const text = given.type === "text";
      const draft = text ? drafts.get(id) : null;
      // The text typed in, in its look while it is (R5's C5c).
      const look = text && id === view.editing ? editedLook(given) : given;
      const layer = draft ? drafted(look, draft) : look;
      if (isWash(layer)) return { id, layer, within, wash: true };
      const item = { id, layer, within, at: [view.x + layer.x * view.width, view.y + layer.y * view.height], draft: !!draft };
      if (layer.type === "shape") return { ...item, shape: true };
      if (layer.type === "image") {
        item.picture = pictureOf(layer, pictures);
        if (!item.picture) {
          if (layer.src && !pictures.get(layer.src)?.complete) waiting.push(layer.src);
          return { ...item, missing: true };
        }
        // Drawn with the grade it had until its own is made (editedPicture.js).
        if (item.picture.isPending) waiting.push(layer.src);
      }
      settle(item, view.width);
      return item;
    });
    const drawable = items.filter((item) => !item.wash && !item.shape && !item.missing);

    // Over what may be kept: the nodes seen furthest from the middle at half the density,
    // until what is seen fits. One past its cap stays a piece there (the plan's 2.9), whether
    // or not its whole would fit: that whole would take more than the piece and the stand-in.
    const seen = drawable.filter((item) => item.seen);
    let wanted = seen.reduce((sum, item) => sum + item.bytes, 0);
    let overBudget = false;
    for (const item of [...seen].sort((a, b) => apart(b.box, middle) - apart(a.box, middle))) {
      if (wanted <= budget) break;
      wanted -= item.bytes;
      if (item.cut) settleCut(item, item.W / 2, geometryAt(item.layer, item.W / 2, item.picture, item.geometry));
      else settle(item, item.W / 2);
      wanted += item.bytes;
      overBudget = true;
    }
    // A piece is made once what it needs has stood still (R5's C6).
    for (const item of drawable) if (item.cut && item.seen) item.due = dueOf(item);

    // Those near, nearest the middle first, as long as what is kept has room for them with
    // what is seen (by the bytes each would take at this density, as it is made or not:
    // the same each compose). One past that is not made, and what it has may go: made, it
    // would push out what is wanted and be made again at the next compose (a drag's), and
    // the next frame's (the queue never empty).
    let room = budget - wanted;
    const nearBy = drawable.filter((item) => !item.seen && apart(item.box, area) <= NEAR)
      .sort((a, b) => apart(a.box, middle) - apart(b.box, middle));
    for (const item of nearBy) {
      if (item.estimate > room) continue;
      room -= item.estimate;
      item.near = true;
    }
    // What is not made yet: a draft first (the text typed: made in this compose, whatever the
    // budget, 4.3), then those seen, then those near, nearest the middle first.
    // A node past its cap: its stand-in, then its piece, as one.
    const toMake = (item) => (item.cut
      ? ((item.seen || item.near) && wantsStandIn(item)) || (item.seen && item.due)
      : !item.entry && (item.seen || item.near) && !held(item));
    const queue = drawable.filter(toMake)
      .sort((a, b) => (b.draft - a.draft) || (b.seen - a.seen) || (apart(a.box, middle) - apart(b.box, middle)));
    let made = 0;
    for (const item of queue) {
      if (made > 0 && !item.draft && now() - start >= budgetMs) break;
      if (item.cut) {
        // Two nodes of the same content: one stand-in.
        if (wantsStandIn(item)) item.standIn = touch(item.standInKey) ?? makeStandIn(item, view.attrs);
        if (item.seen && item.due) Object.assign(item, { piece: makePiece(item, view.attrs), covered: true });
      } else {
        // Two nodes of the same content: one picture.
        item.entry = touch(item.key) ?? make(item, view.attrs);
      }
      made += 1;
    }

    // Drawn in order: a wash and a shape as they are; a node from its picture, or from the one it had,
    // stretched; one behind the subject through its occluded picture; what is in a group that
    // is seen through on the group's canvas.
    const inUse = new Set();
    const report = [];
    let margin = null;
    hidOf.clear();
    // What is in each group that is in none, by its id; the one of them open now.
    const inGroup = new Map();
    for (const item of items) {
      if (!item.within) continue;
      const [{ id }] = item.within;
      if (!inGroup.has(id)) inGroup.set(id, []);
      inGroup.get(id).push(item);
    }
    let outer = null;
    const alive = new Set();
    drawInGroups(ctx, items, {
      open({ id }, target) {
        const isOuter = target === ctx;
        if (isOuter) {
          for (const item of inGroup.get(id)) begin(item);
          outer = openGroup(id, inGroup.get(id).filter(({ shown }) => shown));
        }
        if (outer.made) alive.add(id);
        return isOuter || !outer.ctx ? outer.ctx : groupCanvas(id, outer.made, view.attrs);
      },
      close({ id, opacity }, c, target) {
        const made = target === ctx ? outer.made : groupOf.get(id);
        if (!target || !made) return;
        const [dx, dy] = target === ctx ? outer.by : [0, 0];
        target.save();
        target.globalAlpha = opacity / 100;
        target.drawImage(made.canvas, made.x + dx, made.y + dy);
        target.restore();
        if (target === ctx) made.key = outer.key;
      },
      discard: ({ id }) => dropGroup(id),
    }, (item, c) => {
      if (!item.within) begin(item);
      const { id, record, shown } = item;
      if (!shown) return;
      // In a group whose canvas is as it was (no context): as it was drawn on it.
      const drawn = c ? shown.draw(c) : asKept(item);
      if (c && item.within) outer.made.drawn.push(drawn);
      if (!drawn?.box) return;
      if (shown.made) useOccluded(shown.made, id, inUse);
      Object.assign(record, { ...drawn, drawn: true, ...(item.at && { at: item.at }), ...(item.cut && { standIn: drawn.standIn ? "drawn" : record.standIn }) });
      if (drawn.cut && item.covered) margin = Math.min(margin ?? Infinity, item.piece.margin);
      if (counts) counts.draws += 1;
    });
    for (const id of [...groupOf.keys()]) if (!alive.has(id)) dropGroup(id);
    // What was retired and not drawn from now; then, past the budget, those used least lately
    // first, none of those drawn now nor those near that it has room for.
    for (const entry of [...retired]) if (!inUse.has(entry)) drop(entry);
    for (const item of drawable) if (item.near && item.entry) inUse.add(item.entry);
    // A stand-in is not let go of while its node is seen, nor while near with room for it.
    for (const item of drawable) if (item.cut && (item.seen || item.near) && item.standIn) inUse.add(item.standIn);
    for (const id of [...stillOf.keys()]) if (!drawable.some((item) => item.id === id && item.cut)) stillOf.delete(id);
    // A draft's picture of before (a key before) that nothing draws from now, let go of.
    for (const item of drawable) {
      if (!item.draft || !item.entry) continue;
      const before = kept.get(draftKeys.get(item.id));
      if (before && before !== item.entry && !inUse.has(before)) forget(draftKeys.get(item.id));
      draftKeys.set(item.id, item.key);
    }
    for (const id of [...draftKeys.keys()]) if (!drafts.has(id)) draftKeys.delete(id);
    for (const [key, entry] of kept) {
      if (bytes <= budget) break;
      if (!inUse.has(entry)) forget(key);
    }
    // Settled: every node seen drawn from its own picture, at the density it is given (its
    // own, half that over budget, or the cap's), and no sticker waited for. One past its cap:
    // its stand-in made and a piece at that density holding what is on ctx drawn, none
    // waiting to be still.
    const ready = (item) => (item.cut ? item.covered && !wantsStandIn(item) : !!item.entry);
    const settled = !waiting.length && seen.every(ready) && !offPhase && stillIn === 0;
    last = { settled, overBudget, nodes: report, waiting, queued: queue.length - made, stillIn, margin };
    return { ...(counts && { draws: counts.draws, rasters: counts.rasters }), settled };

    // An item about to be drawn: its record (stats' nodes), and what it is drawn from now
    // (`shown`), null where nothing of it is: { of: the numbers of its picture or pictures,
    // made: its occluded picture, box: what it covers on ctx, draw(c): draws it on a context
    // whose px are ctx's, and gives what its record says of that (`box`, where its block went:
    // none where nothing was drawn) }.
    function begin(item) {
      const { id, layer } = item;
      const occluded = behind(layer);
      const record = { id, drawn: false, occluded };
      report.push(record);
      Object.assign(item, { record, shown: null });
      if (occluded) hidOf.set(id, hiddenBy(layer, view));
      if (item.wash) {
        const made = occluded ? occludedWash(layer, view) : null;
        if (made) inUse.add(made);
        if (occluded && !made) return;
        item.shown = {
          of: [], made, box: washReach(layer, view),
          draw(c) {
            if (made) drawOccluded(c, made, view);
            else drawWashAt(c, layer, view);
            return { box: washBox(layer, view) };
          },
        };
      } else if (item.shape) {
        const box = shapeReach(layer, view.width, ...item.at);
        if (apart(box, area) > 0) return;
        const made = occluded ? occludedShape(layer, box, view) : null;
        if (made) inUse.add(made);
        if (occluded && !made) return;
        item.shown = { of: [], made, box, draw: (c) => ({ box: made ? drawOccluded(c, made, view) : drawShape(c, layer, view.width, ...item.at) }) };
      } else if (item.cut) {
        // Past its cap (R5's C6): its piece, or its stand-in, or its background alone.
        Object.assign(record, { density: null, stale: !item.covered, cut: false, covered: item.covered, standIn: item.standIn ? "made" : null, fits: false, piece: null });
        if (!item.seen) return;
        // First sight with no room for it near: the stand-in made at once.
        if (item.need0 && !item.piece && wantsStandIn(item)) item.standIn = touch(item.standInKey) ?? makeStandIn(item, view.attrs);
        const { piece, standIn, need0, covered } = item;
        const made = occluded ? occludedCut(item) : null;
        if (piece) inUse.add(piece);
        if (made) inUse.add(made);
        if (occluded && !made) return;
        item.shown = {
          of: need0 ? [piece?.serial, !covered && standIn?.serial] : [], made, box: item.box,
          draw(c) {
            if (!made) return placeCut(c, item, item.at);
            return { box: drawOccluded(c, made, view), piece: null, ...(made.drawnAs ?? { cut: false, standIn: false, density: null }) };
          },
        };
      } else {
        const had = lastOf.get(id);
        const entry = item.entry ?? (had && !had.released ? had : null);
        Object.assign(record, { density: entry?.W ?? null, stale: !item.entry });
        if (pieces) Object.assign(record, { cut: false, covered: null, standIn: null, fits: item.fits, piece: null });
        if (!entry || item.missing || !item.seen) return;
        inUse.add(entry);
        if (item.entry) lastOf.set(id, item.entry);
        const box = reachOn(item, entry, view);
        const made = occluded ? occludedNode(item, entry, box, view) : null;
        if (made) inUse.add(made);
        if (occluded && !made) return;
        item.shown = { of: [entry.serial], made, box, draw: (c) => ({ box: made ? drawOccluded(c, made, view) : place(c, item, entry, view.width, item.at) }) };
      }
    }

    // The canvas of a group that is in none, `shown` what of it is drawn (begin's), in order:
    // `made`, null where none of it is on ctx; `by`, how far from where it was composed it is
    // drawn; its `key`; and `ctx`, what is in it is drawn on, null where it is as it was.
    function openGroup(id, shown) {
      const nothing = { made: null, ctx: null };
      if (!shown.length) return nothing;
      const from = placeOf(shown[0]);
      const key = JSON.stringify([view.width, view.height, shown.map((item) => partOf(item, from))]);
      const had = groupOf.get(id);
      if (had?.key === key) {
        if (!samePlace(from, had.lastAt)) Object.assign(had, { lastAt: from, movedAt: view.now });
        const off = [from[0] - had.from[0], from[1] - had.from[1]];
        const by = off.map(Math.round);
        // Moved by a part of a px (more than 1/64, as an occluded picture's): once it is still.
        const isExact = off.every((v, i) => Math.abs(v - by[i]) <= 1 / 64);
        const wait = isExact ? 0 : RESIZE_SETTLE_MS - (view.now - had.movedAt);
        if ((isExact || wait > 0) && covers(had, by, view, moved(had.box, ...by))) {
          stillIn = Math.max(stillIn, wait);
          return { made: had, by, key, ctx: null, shown };
        }
      }
      const box = shown.map((item) => item.shown.box).reduce(union);
      const at = canvasAbout(box, view);
      if (!at) return nothing;
      const c = groupCanvas(id, at, view.attrs);
      const made = Object.assign(groupOf.get(id), { cut: at.cut, box, from, lastAt: from, movedAt: -Infinity, drawn: [] });
      if (counts) counts.groupComposes += 1;
      return { made, by: [0, 0], key, ctx: c, shown };
    }
    // Where an item is on ctx: its place, a wash its box's corner.
    function placeOf({ at, layer }) {
      return at ?? [view.x + (layer.rect?.x ?? 0) * view.width, view.y + (layer.rect?.y ?? 0) * view.height];
    }
    // What of a group's canvas an item drawn on it is: the groups in it that it is in, what it
    // is drawn from (begin's: a picture's `src` is that picture's to say), where it is from
    // `from`, and all its fields but its id and its place on the target. How much a picture is
    // stretched is the target's size's and the fields' to say.
    function partOf(item, from) {
      const { layer: { id: _id, x: _x, y: _y, rect, src: _src, ...fields }, within, shown } = item;
      const at = placeOf(item).map((v, i) => near(v - from[i]));
      return [within.slice(1), shown.of, shown.made?.serial, at, rect && [rect.width, rect.height], fields];
    }
    // What is said of a thing in the group open now, drawn as it was: where it was put then,
    // moved with the group.
    function asKept(item) {
      const { made, by, shown } = outer;
      const drawn = made?.drawn[shown.indexOf(item)];
      return drawn && { ...drawn, box: moved(drawn.box, ...by), ...(drawn.piece && { piece: moved(drawn.piece, ...by) }) };
    }

    // The density an item is made at (`W`, or the cap's where its picture would be past
    // it), its key, its picture if kept, where it draws on ctx, its bytes, whether seen.
    function settle(item, W) {
      const { layer } = item;
      let key = keyOf(layer, W);
      item.cut = null;
      const cut = cuts.get(key);
      if (cut) {
        settleCut(item, W, cut);
        return;
      }
      const capped = caps.has(key);
      item.fits = !capped;
      if (capped) {
        W = caps.get(key);
        key = keyOf(layer, W);
      }
      let entry = touch(key);
      let head = null;
      // The picture's box about the node's place, at W (layerBox).
      let extent = entry?.extent;
      if (!entry) {
        head = headOf(layer, W);
        extent = layerBox(layer, W, { measured: head.measured, picture: item.picture });
        const { width: w, height: h } = extent;
        const fit = Math.min(1, maxSide / Math.max(w, h), Math.sqrt(maxPixels / (w * h)));
        // Past its cap, a piece of the view (R5's C6), when asked.
        const geometry = fit < 1 && pieces && !capped ? cutOf(layer, W, head, extent, item.picture) : null;
        if (geometry) {
          if (cuts.size > 4096) cuts.clear();
          cuts.set(key, geometry);
          settleCut(item, W, geometry);
          return;
        }
        if (!capped) item.fits = fit >= 1;
        if (fit < 1) {
          if (caps.size > 4096) caps.clear();
          const to = Math.max(1 / 64, Math.floor(W * fit * 64) / 64);
          caps.set(key, to);
          W = to;
          key = keyOf(layer, W);
          entry = touch(key);
          head = entry ? null : headOf(layer, W);
          extent = entry?.extent ?? layerBox(layer, W, { measured: head.measured, picture: item.picture });
        }
      }
      Object.assign(item, { W, key, entry, head, extent });
      // On ctx: the picture at W drawn view.width / W as large, with the node's background.
      const reach = reachOf(layer, W, extent, entry ? entry.measured : head.measured ?? null);
      item.box = onCtxAt(reach, view.width / W, item.at, layer.rotation);
      item.seen = apart(item.box, area) === 0;
      item.estimate = Math.ceil(extent.width) * Math.ceil(extent.height) * 4;
      item.bytes = entry?.bytes ?? item.estimate;
    }

    // A node past its cap at W (R5's C6, `geometry` its cutOf): what its piece is to hold, at
    // the largest margin whose piece is within maxPixels, or what is on ctx alone at a
    // density it is within at (drawn stretched); whether the piece it has holds what is on
    // ctx (covered); its stand-in if made; where it draws on ctx and its bytes, as settle's.
    function settleCut(item, W, geometry) {
      const { layer, id } = item;
      // `at`: the glyph canvas and reach at the density the last need was asked at.
      let at = geometry;
      const { d, m, need } = pieceWithin(W, maxPixels, (dAt, mAt) => {
        at = dAt === W ? geometry : geometryAt(layer, dAt, item.picture, geometry);
        return needOf(item, at, dAt, mAt);
      });
      const need0 = m === 0 ? need : needOf(item, at, d, 0);
      const key = keyOf(layer, d);
      const had = pieceOf.get(id);
      const live = had && kept.get(had.key) === had ? had : null;
      const covered = !need0 || (live?.cutKey === key && inside(live.need, need0));
      const standInKey = standInKeyOf(layer);
      const standIn = touch(standInKey);
      Object.assign(item, {
        W, geometry, cut: at, d, key, need, need0, margin: m, covered, standIn, standInKey, standInD: standIn?.W ?? geometry.standInD,
        piece: covered || live?.look === lookOf(layer) ? live : null, entry: null, fits: false,
      });
      const reach = reachOf(layer, W, geometry.extent, geometry.head.measured);
      item.box = onCtxAt(reach, view.width / W, item.at, layer.rotation);
      item.seen = apart(item.box, area) === 0;
      item.estimate = geometry.standInBytes;
      item.bytes = (covered && live ? live.bytes : areaOfRect(need) * 4) + (standIn?.bytes ?? geometry.standInBytes);
    }

    // What of a node at density `d` (`geometry` its glyph canvas and reach there) falls on what
    // is on ctx and `m` ctx px about it: in whole px of its glyph canvas from its corner, a px
    // more each way (an unturned text is put on a whole px), within its reach (a glow or
    // shadow reaches past the glyphs); null where none does.
    function needOf(item, geometry, d, m) {
      const { glyph, extent } = geometry;
      const toCtx = affine.mul(affine.translate(item.at[0], item.at[1]), affine.rotateDeg(item.layer.rotation || 0), affine.scale(view.width / d), affine.translate(glyph.at.x, glyph.at.y));
      const { x, y, w, h } = affine.bbox(affine.quad(affine.invert(toCtx), { x: area.x - m, y: area.y - m, w: area.width + 2 * m, h: area.height + 2 * m }));
      const x0 = Math.max(Math.floor(x) - 1, Math.floor(extent.x - glyph.at.x));
      const y0 = Math.max(Math.floor(y) - 1, Math.floor(extent.y - glyph.at.y));
      const x1 = Math.min(Math.ceil(x + w) + 1, Math.ceil(extent.x + extent.width - glyph.at.x));
      const y1 = Math.min(Math.ceil(y + h) + 1, Math.ceil(extent.y + extent.height - glyph.at.y));
      return x1 > x0 && y1 > y0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null;
    }

    // The still rule (R5's C6): whether a seen node past its cap may have its piece made now.
    // Its need moved at the same key (a pan, a drag, a turn): it waits RESIZE_SETTLE_MS from
    // then by view.now (stillIn: the longest wait). So does a new density of the same look at
    // the same W while the target moves: the density a need past maxPixels fits at
    // (pieceWithin's) goes with the part of a px the view is at. A new key otherwise (a zoom,
    // a key typed, a size), or the node measured again (its face come: fontsLoaded), is made
    // at once; a first sight too, unless the target is moving. A draft's at once; one held
    // (view.hold) that has a piece or a stand-in to draw, and one covered, not at all.
    function dueOf(item) {
      const was = stillOf.get(item.id);
      const look = lookOf(item.layer);
      let since;
      if (!was) since = moving ? view.now : -Infinity;
      else if (was.key !== item.key && moving && was.W === item.W && was.look === look) since = view.now;
      else if (was.key !== item.key || was.geometry !== item.geometry) since = -Infinity;
      else if (!sameRect(was.need, item.need0)) since = view.now;
      else ({ since } = was);
      stillOf.set(item.id, { key: item.key, need: item.need0, since, W: item.W, look, geometry: item.geometry });
      if (item.covered) return false;
      if (item.draft) return true;
      if (holds(item.id) && (item.piece || item.standIn)) return false;
      const wait = RESIZE_SETTLE_MS - (view.now - since);
      if (wait <= 0) return true;
      stillIn = Math.max(stillIn, wait);
      return false;
    }

    // A node past its cap placed at `at` (ctx px; R5's C6): its piece, with its stand-in under
    // it where the piece is not when the piece does not hold what is on ctx; its stand-in
    // alone without a piece of its look; its background alone where none of its picture is on
    // ctx. Returns its block's box on ctx, the piece's rect on ctx, whether the stand-in was
    // drawn and the lowest density drawn; null where nothing could be.
    function placeCut(c, item, at) {
      const { layer, piece, standIn } = item;
      if (!item.need0) {
        const { measured } = item.geometry.head;
        beginLayer(c, layer, view.width, at[0], at[1], { measured: item.W === view.width ? measured : null });
        c.restore();
        const block = blockOf(layer, item.W, measured, item.picture);
        const k = view.width / item.W;
        return { box: { x: at[0] + block.x * k, y: at[1] + block.y * k, width: block.width * k, height: block.height * k }, cut: false, piece: null, standIn: false, density: null };
      }
      const shown = standIn && onGlyphs(item, standIn);
      const under = !item.covered && standIn ? { raster: underOf(shown), stretch: stretchFor(standIn, layer, view.width) } : null;
      if (piece) {
        const { box, corner, stretch } = placed(c, item, piece, view.width, at, { own: item.covered, under });
        const { need } = piece;
        const rect = onCtx({ x: (corner.x + need.x) * stretch, y: (corner.y + need.y) * stretch, width: need.width * stretch, height: need.height * stretch }, at, layer.rotation);
        return { box, cut: true, piece: rect, standIn: !!under, density: under ? Math.min(piece.W, standIn.W) : piece.W };
      }
      if (!standIn) return null;
      return { box: placed(c, item, shown, view.width, at).box, cut: false, piece: null, standIn: true, density: standIn.W };
    }

    // A node past its cap behind the subject (R5's C6): on a canvas cut to what is on ctx and
    // its piece's margin about it. While its piece waits (not covered), the one it had, if
    // made for it as it is now but where the target was, is drawn moved by whole px as in a
    // pan (not settled), not made again; else made from what it is drawn from now (its piece,
    // its stand-in where that shows: `of`).
    function occludedCut(item) {
      const { layer } = item;
      const had = occludedOf.get(item.id);
      const waits = !item.covered && had && !had.released && kept.get(had.key) === had && had.key === occludedKeyOf(had.of, layer, view);
      let made = waits ? occludedAt(had.key, view, item.box, true) : null;
      if (!made) {
        const of = `${item.need0 && item.piece ? `p${item.piece.serial}` : ""}/${!item.covered && item.standIn ? `s${item.standIn.serial}` : ""}`;
        const okey = occludedKeyOf(of, layer, view);
        let drawn = null;
        made = occludedAt(okey, view, item.box) ?? buildOccluded(item.box, view, layer, okey, (on, ox, oy) => {
          drawn = placeCut(on, item, [ox + layer.x * view.width, oy + layer.y * view.height]);
          return drawn?.box ?? null;
        }, { by: item.margin, of });
        // What it was made from (a piece, the stand-in, at what density), for stats.
        if (made && drawn) made.drawnAs = { cut: drawn.cut, standIn: drawn.standIn, density: drawn.density };
      }
      return made;
    }
  }

  // ── Past the cap (R5's C6) ────────────────────────────────────────────────

  // A node past its cap at W drawn as a piece: its glyph canvas there (pictureBox), its
  // reach (`extent`, layerBox's), what it is measured with (`head`), whether it has glow or
  // shadows, whether they are too sharp at the stand-in's density to be drawn from it
  // (`hard`: pressed for each piece), its stand-in's density and bytes, and the face it was
  // measured before (faceToCome's: let go of at fontsLoaded once that has loaded, and
  // measured again).
  function cutOf(layer, W, head, extent, picture) {
    const effects = shadowsOf(layer, W).length > 0;
    const { d: standInD, bytes: standInBytes } = standInOf(layer, W, extent, picture, effects);
    const hard = effects && blurOf(shadowsOf(layer, standInD)) < SHARP_BLUR_PX;
    return {
      W, head, glyph: pictureBox(layer, W, { measured: head.measured, picture }), extent, effects, hard, standInD, standInBytes, face: faceToCome(layer),
    };
  }
  // The same at another density `d` a piece is made at, `from` its cutOf at W: where it is
  // too large at W, and half W over budget (kept by its key). Its effects and stand-in are
  // `from`'s: a node has one stand-in at any W.
  function geometryAt(layer, d, picture, from) {
    const key = JSON.stringify(["at", keyOf(layer, d)]);
    if (!cuts.has(key)) {
      const head = headOf(layer, d);
      const extent = layerBox(layer, d, { measured: head.measured, picture });
      cuts.set(key, { ...from, W: d, head, glyph: pictureBox(layer, d, { measured: head.measured, picture }), extent, face: faceToCome(layer) });
    }
    return cuts.get(key);
  }
  // The largest density, to 1/64 px, at which a node's stand-in is within STAND_IN_EDGE a
  // side and STAND_IN_PIXELS in all (half that a canvas with glow or shadows: two are kept),
  // from its reach at W; and its bytes.
  function standInOf(layer, W, extent, picture, effects) {
    const most = effects ? STAND_IN_PIXELS / 2 : STAND_IN_PIXELS;
    const fitOf = ({ width, height }) => Math.min(1, STAND_IN_EDGE / Math.max(width, height), Math.sqrt(most / (width * height)));
    let d = Math.max(1 / 64, Math.floor(W * fitOf(extent) * 64) / 64);
    for (;;) {
      const size = standInSize(layer, d, picture);
      const fit = fitOf(size);
      if (fit >= 1 || d <= 1 / 64) return { d, bytes: size.width * size.height * 4 * (effects ? 2 : 1) };
      d = Math.max(1 / 64, Math.min(d - 1 / 64, Math.floor(d * fit * 64) / 64));
    }
  }
  // A stand-in's canvas at `d`: its glyph canvas laid out to scale, with its shadows' reach.
  function standInSize(layer, d, picture) {
    const box = pictureBox(layer, d, { measured: headOf(layer, d).measured, picture, layout: "exact" });
    const shadows = shadowsOf(layer, d);
    if (!shadows.length) return box;
    const { W: width, H: height } = pressedBox(box.width, box.height, shadows);
    return { width, height };
  }
  // Whether a node past its cap wants its stand-in made: it has none, and is not a draft
  // without glow or shadows (a draft's piece is all of it; one with them draws them from it).
  const wantsStandIn = (item) => !item.standIn && (!item.draft || item.geometry.effects);
  // What of a stand-in is drawn under a piece: its picture, with its glow and shadows.
  const underOf = ({ raster }) => (raster.below ? { picture: raster.below, at: { x: raster.at.x - raster.pad, y: raster.at.y - raster.pad } } : raster);
  // A node's stand-in as it is drawn beside or instead of its piece: a text's picture moved
  // down by its first baseline's difference from the glyphs' at the piece's density, `d`
  // (the stand-in laid out to scale, the glyphs as the page lays them out in its block), as
  // its glow and shadows are under a piece (makePiece): its words go on from the piece's.
  // Its block (stats' box) is where it was: the same block as the piece's, to scale.
  function onGlyphs(item, standIn) {
    const { glyph } = item.cut;
    if (glyph.baseline === null || standIn.baseline === null) return standIn;
    const f = item.d / standIn.W;
    const { raster } = standIn;
    return { ...standIn, raster: { ...raster, at: { x: raster.at.x, y: raster.at.y + (glyph.baseline - standIn.baseline * f) / f } } };
  }

  // A node's stand-in made: the whole node at its density, laid out to scale; with glow or
  // shadows, those alone (pressEffects: a piece's are drawn from them) and the picture over
  // them (drawn where no piece is), its glyphs let go of where `below` has them.
  function makeStandIn(item, attrs) {
    const { layer, standInD: d } = item;
    const head = headOf(layer, d);
    const scratches = [];
    const glyphs = rasterLayer(layer, d, { ...head, attrs, pictures, press: false, scratches, layout: "exact" });
    for (const canvas of scratches) releaseCanvasImage(canvas);
    const raster = glyphs.shadows.length ? { ...glyphs, ...pressEffects(glyphs.picture, glyphs.shadows, attrs) } : glyphs;
    if (raster.below && raster.k === 1) {
      releaseCanvasImage(raster.picture);
      raster.picture = null;
    }
    counted("standInRasters");
    const face = faceToCome(layer);
    return keep(item.standInKey, {
      serial: ++serials, raster, W: d, measured: null, baseline: pictureBox(layer, d, { measured: head.measured, picture: item.picture, layout: "exact" }).baseline,
      provisional: !!face, face, look: lookOf(layer), standIn: true,
      bytes: bytesOf(raster.picture) + bytesOf(raster.below) + bytesOf(raster.effects), released: false,
      size: sizeOf(layer), block: blockOf(layer, d, head.measured, item.picture),
    });
  }

  // A node's piece made: what of its glyph canvas at `d` its need holds (rasterLayer's cut),
  // its glow and shadows drawn under the glyphs (destination-over): its stand-in's, d / the
  // stand-in's density as large, placed by the node's px and a text's moved down by its first
  // baseline's difference (the stand-in laid out to scale, the glyphs as the page lays them
  // out); or, too sharp for that, pressed for it (pressUnder). Its piece of before let go of:
  // one a node.
  function makePiece(item, attrs) {
    const { layer, id, d, need, standIn, geometry, cut: { head, glyph } } = item;
    const scratches = [];
    const raster = rasterLayer(layer, d, { ...head, attrs, pictures, press: false, scratches, cut: need });
    for (const canvas of scratches) releaseCanvasImage(canvas);
    if (raster.shadows.length && geometry.hard) pressUnder(item, raster.picture, attrs);
    else if (raster.shadows.length) {
      const { raster: s, W: ds, baseline } = standIn;
      const f = d / ds;
      const dy = glyph.baseline === null ? 0 : glyph.baseline - baseline * f;
      drawUnder(raster.picture, s.effects, {
        x: (s.at.x - s.pad) * f - glyph.at.x - need.x, y: (s.at.y - s.pad) * f - glyph.at.y - need.y + dy, width: (s.effects.width / s.k) * f, height: (s.effects.height / s.k) * f,
      });
    }
    counted("pieceRasters");
    const had = pieceOf.get(id);
    if (had && kept.get(had.key) === had) forget(had.key);
    const key = JSON.stringify(["piece", id, item.key]);
    // Laid out by what was measured before its face had loaded (its face come since, its
    // fontsLoaded not yet heard): made again at fontsLoaded too, from what is measured then.
    const face = faceToCome(layer) ?? item.cut.face ?? item.geometry.face;
    const entry = keep(key, {
      serial: ++serials, raster, W: d, key, cutKey: item.key, need, margin: item.margin, measured: head.measured, piece: true,
      provisional: !!face, face, look: lookOf(layer), bytes: bytesOf(raster.picture), released: false,
      size: sizeOf(layer), block: blockOf(layer, d, head.measured, item.picture),
    });
    pieceOf.set(id, entry);
    return entry;
  }

  // A piece's glow and shadows alone (`effects`) drawn under its glyphs at `rect` (its px).
  function drawUnder(piece, effects, rect) {
    const px = piece.getContext("2d");
    px.save();
    px.setTransform(1, 0, 0, 1, 0, 0);
    px.globalCompositeOperation = "destination-over";
    px.imageSmoothingQuality = "high";
    px.drawImage(effects, rect.x, rect.y, rect.width, rect.height);
    px.restore();
  }
  // A piece's glow and shadows too sharp to come from its stand-in (a hard shadow), pressed
  // for it: what of the glyph canvas its need and the whole's pad about it hold (so that what
  // casts a shadow into the need is there), at `d`, or where that is past maxPixels at the
  // density it fits at, laid out to scale and a text's moved down by its first baseline's
  // difference (as a stand-in's); its glow and shadows alone (pressEffects) drawn under the
  // piece's glyphs, d / that as large. Returns that density.
  function pressUnder(item, piece, attrs) {
    const { layer, d, need, cut: { head, glyph } } = item;
    const { pad } = pressedBox(glyph.width, glyph.height, shadowsOf(layer, d));
    const reach = { x: need.x - pad, y: need.y - pad, width: need.width + 2 * pad, height: need.height + 2 * pad };
    const ws = Math.max(1 / 64, Math.min(d, Math.floor(d * Math.sqrt(maxPixels / areaOfRect(reach)) * 64) / 64));
    const scaled = ws !== d;
    const f = d / ws;
    const headS = scaled ? headOf(layer, ws) : head;
    const box = scaled ? pictureBox(layer, ws, { measured: headS.measured, picture: item.picture, layout: "exact" }) : glyph;
    // The reach in the glyph canvas's px at ws, whole px, within it.
    const x0 = Math.max(0, Math.floor((glyph.at.x + reach.x) / f - box.at.x));
    const y0 = Math.max(0, Math.floor((glyph.at.y + reach.y) / f - box.at.y));
    const x1 = Math.min(box.width, Math.ceil((glyph.at.x + reach.x + reach.width) / f - box.at.x));
    const y1 = Math.min(box.height, Math.ceil((glyph.at.y + reach.y + reach.height) / f - box.at.y));
    if (x1 <= x0 || y1 <= y0) return ws;
    const cut = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
    const scratches = [];
    const glyphs = rasterLayer(layer, ws, { ...headS, attrs, pictures, press: false, scratches, cut, layout: scaled ? "exact" : null });
    for (const canvas of scratches) releaseCanvasImage(canvas);
    const fx = pressEffects(glyphs.picture, glyphs.shadows, attrs);
    const dy = scaled && glyph.baseline !== null ? glyph.baseline - box.baseline * f : 0;
    drawUnder(piece, fx.effects, {
      x: (box.at.x + cut.x - fx.pad) * f - glyph.at.x - need.x, y: (box.at.y + cut.y - fx.pad) * f - glyph.at.y - need.y + dy,
      width: (fx.effects.width / fx.k) * f, height: (fx.effects.height / fx.k) * f,
    });
    for (const canvas of [glyphs.picture, fx.below, fx.effects]) releaseCanvasImage(canvas);
    return ws;
  }

  // A node's picture made: rasterLayer, pressed. Only what placing it draws from is kept:
  // with shadows `below` (it has the picture in it), and the picture too where it is
  // drawn over them (made smaller, k < 1); without, the picture.
  function make(item, attrs) {
    const { layer, W, head, extent } = item;
    // A sticker's outline is drawn on a canvas as large as its picture: let go of at once.
    const scratches = [];
    const raster = rasterLayer(layer, W, { ...head, attrs, pictures, press: true, scratches });
    for (const canvas of scratches) releaseCanvasImage(canvas);
    if (raster.below && raster.k === 1) {
      releaseCanvasImage(raster.picture);
      raster.picture = null;
    }
    counted();
    // A text made before its face had loaded: made again at fontsLoaded once it has.
    const face = faceToCome(layer);
    return keep(item.key, {
      serial: ++serials, raster, W, extent, measured: head.measured ?? null, provisional: !!face, face, look: lookOf(layer), scaledLook: scaledLookOf(layer),
      bytes: bytesOf(raster.picture) + bytesOf(raster.below), released: false,
      size: sizeOf(layer), block: blockOf(layer, W, head.measured, item.picture),
    });
  }
  // A node's block about its place at W, before it is turned: a text's lines (their middle
  // on the place, layerRaster's textGeometry), a sticker's picture.
  function blockOf(layer, W, measured, picture) {
    if (layer.type === "image") {
      const width = sizeOf(layer) * W;
      const height = picture?.naturalWidth ? (width * picture.naturalHeight) / picture.naturalWidth : width;
      return { x: -width / 2, y: -height / 2, width, height };
    }
    const { tw, th } = measured;
    return { x: -tw / 2, y: -th / 2, width: tw, height: th };
  }

  // A node placed at `at` (ctx px) for a target `width` wide: from a picture of its
  // density (to 1/64 px) as the file draws it, an unturned text on a whole px; from one of
  // another, stretched. Its own picture's measures are its text's; one of before, of
  // another text maybe, has its background measured on ctx as the file does.
  // Returns where its block went on ctx (stats' box): moved with the picture to the whole
  // px an unturned text is put on, as large as it is drawn.
  function place(ctx, item, entry, width, at) {
    return placed(ctx, item, entry, width, at).box;
  }
  // The same, with where the picture's corner went and how large it was drawn. `own`: the
  // node's own picture (its measures its text's); `under`, finishLayer's (a piece's).
  function placed(ctx, item, entry, width, at, { own = entry === item.entry, under = null } = {}) {
    const { layer } = item;
    const stretch = stretchFor(entry, layer, width);
    beginLayer(ctx, layer, width, at[0], at[1], { measured: own && stretch === 1 ? entry.measured : null });
    const corner = finishLayer(ctx, entry.raster, layer, at[0], at[1], { stretch, under });
    const { block, raster } = entry;
    const [dx, dy] = [corner.x - raster.at.x, corner.y - raster.at.y];
    const box = { x: at[0] + (block.x + dx) * stretch, y: at[1] + (block.y + dy) * stretch, width: block.width * stretch, height: block.height * stretch };
    return { box, corner, stretch };
  }
  // What a wash covers on ctx (scrimCoverageRect of its box), not turned.
  function washBox(layer, view) {
    const r = layer.rect || { x: 0, y: 0, width: 1, height: 1 };
    return scrimCoverageRect(layer, { x: view.x + r.x * view.width, y: view.y + r.y * view.height, width: r.width * view.width, height: r.height * view.height });
  }

  function drawWashAt(ctx, layer, view) {
    if (!view.x && !view.y) {
      drawWash(ctx, layer, view.width, view.height);
      return;
    }
    ctx.save();
    ctx.translate(view.x, view.y);
    drawWash(ctx, layer, view.width, view.height);
    ctx.restore();
  }

  // ── Behind the subject (4.5) ──────────────────────────────────────────────

  // What a node drawn from `entry` covers on ctx: with a picture of before, stretched (a
  // zoom, its content changed), what that draws too.
  const reachOn = (item, entry, view) => (entry === item.entry ? item.box
    : union(item.box, onCtxAt(entry.extent, stretchFor(entry, item.layer, view.width), item.at, item.layer.rotation)));
  // What a wash covers on ctx, turned as it is.
  function washReach(layer, view) {
    const r = layer.rect || { x: 0, y: 0, width: 1, height: 1 };
    const [w, h] = [r.width * view.width, r.height * view.height];
    const centre = [view.x + r.x * view.width + w / 2, view.y + r.y * view.height + h / 2];
    return onCtx({ x: -w / 2 - 1, y: -h / 2 - 1, width: w + 2, height: h + 2 }, centre, layer.rotation);
  }

  // A node behind the subject, on a canvas the size of its box on ctx (past the target too;
  // `box`, reachOn's), what the depth hides of it taken away there as paintLayers does on one
  // the target's size; kept, and drawn on ctx on a whole px (drawOccluded). From its own
  // picture, or from the one it had, stretched: placed there as on the target.
  function occludedNode(item, entry, box, view) {
    const { layer } = item;
    const okey = occludedKeyOf(entry.serial, layer, view);
    return occludedAt(okey, view, box) ?? buildOccluded(box, view, layer, okey, (c, ox, oy) => (
      place(c, item, entry, view.width, [ox + layer.x * view.width, oy + layer.y * view.height])
    ));
  }
  function occludedWash(layer, view) {
    const box = washReach(layer, view);
    const okey = occludedKeyOf("wash", layer, view);
    return occludedAt(okey, view, box) ?? buildOccluded(box, view, layer, okey, (c, ox, oy) => {
      c.save();
      c.translate(ox, oy);
      drawWash(c, layer, view.width, view.height);
      c.restore();
      return null;
    });
  }
  function occludedShape(layer, box, view) {
    const okey = occludedKeyOf("shape", layer, view);
    return occludedAt(okey, view, box) ?? buildOccluded(box, view, layer, okey, (c, ox, oy) => (
      drawShape(c, layer, view.width, ox + layer.x * view.width, oy + layer.y * view.height)
    ));
  }
  // The occluded picture kept for `okey`, if it can be drawn where the target is now: made
  // where the target was at the same part of a px (to 1/64), so that the pan moves it by
  // whole px, its glyphs and the depth's edge where a picture made now would have them; or
  // at another while a pan goes on (`view.panning`, which then is not settled). One cut
  // (buildOccluded) only while it still has what of `box` (the node's on ctx now) is on ctx.
  // Else none, the one kept let go of, to be made again.
  function occludedAt(okey, view, box, panning = view.panning) {
    const made = touch(okey);
    if (!made) return null;
    const part = (v) => {
      const f = ((v % 1) + 1) % 1;
      return Math.min(f, 1 - f);
    };
    if (covers(made, panOf(made, view), view, box) && part(view.x - made.from[0]) <= 1 / 64 && part(view.y - made.from[1]) <= 1 / 64) return made;
    if (panning) {
      offPhase = true;
      return made;
    }
    forget(okey);
    return null;
  }
  // What hides `layer` behind the subject on the target of `view`: the depth's field, the
  // layer's z and the feather, put on the target by the depth's placement, matrix and clip,
  // in the target's px.
  function hiddenBy(layer, { depth, width, height }) {
    return {
      field: depth.field, z: layer.z, feather: depth.feather ?? 0, placement: depth.placement, matrix: depth.matrix,
      clip: depth.clip ?? null, width, height,
    };
  }
  // What is on ctx: `view.area`, or the target.
  const areaOf = (view) => view.area ?? { x: view.x, y: view.y, width: view.width, height: view.height };
  // A box and `by` px about it, on whole px: [x0, y0, x1, y1].
  const pxAbout = (r, by) => [Math.floor(r.x - by), Math.floor(r.y - by), Math.ceil(r.x + r.width + by), Math.ceil(r.y + r.height + by)];
  const meet = (a, b) => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
  // How far the target has moved on ctx since an occluded picture was made, in whole px.
  const panOf = (made, view) => [Math.round(view.x - made.from[0]), Math.round(view.y - made.from[1])];
  // Whether a picture made at its place on ctx and drawn `by` px from there (an occluded one,
  // a group's canvas) has what of `box` is on ctx: one not cut has all of it.
  function covers(made, by, view, box) {
    if (!made.cut) return true;
    const [x, y] = [made.x + by[0], made.y + by[1]];
    const [x0, y0, x1, y1] = meet(pxAbout(box, 1), pxAbout(areaOf(view), 0));
    return x1 <= x0 || y1 <= y0 || (x0 >= x && y0 >= y && x1 <= x + made.width && y1 <= y + made.height);
  }
  // The canvas a box on ctx is drawn on: it and a px about it, on whole px, past the target
  // too. One too large to make whole (past maxSide or maxPixels, as a node's picture) is cut
  // to what is on ctx (`view.area`) and `by` px about it, or to what is on ctx where that is
  // too large still (ctx is as large); such a one is drawn again while what of the box is on
  // ctx is in it (covers). Null where none of it is.
  function canvasAbout(box, view, by = NEAR) {
    const whole = pxAbout(box, 1);
    const large = ([x0, y0, x1, y1]) => x1 - x0 > maxSide || y1 - y0 > maxSide || (x1 - x0) * (y1 - y0) > maxPixels;
    const cut = large(whole);
    let [x0, y0, x1, y1] = whole;
    if (cut) {
      const area = areaOf(view);
      const aboutArea = meet(whole, pxAbout(area, by));
      [x0, y0, x1, y1] = large(aboutArea) ? meet(whole, pxAbout(area, 0)) : aboutArea;
    }
    return x1 <= x0 || y1 <= y0 ? null : { x: x0, y: y0, width: x1 - x0, height: y1 - y0, cut };
  }
  // On a canvas of its box (canvasAbout): a part dragged off the artboard is seen (the
  // owner's 甲2), and nothing hides it there (the depth is the photo's). One cut is drawn again
  // for a pan of less than `by` px (occludedAt), and made again once it has not what is on ctx.
  function buildOccluded(box, view, layer, okey, drawOn, { by = NEAR, of = null } = {}) {
    const at = canvasAbout(box, view, by);
    if (!at) return null;
    const canvas = scratchCanvasWith(view.attrs, at.width, at.height);
    const c = canvas.getContext("2d");
    // The target's (0, 0) on it.
    const [ox, oy] = [view.x - at.x, view.y - at.y];
    const block = drawOn(c, ox, oy);
    const hid = hiddenBy(layer, view);
    occludeOn(c, hid, ox, oy);
    if (counts) counts.occlusionBuilds += 1;
    return keep(okey, { serial: ++serials, occluded: true, key: okey, of, canvas, ...at, from: [view.x, view.y], block, bytes: bytesOf(canvas), released: false });
  }
  // Where it was made, moved as far as the target has moved on ctx since, to a whole px: by
  // whole px but while a pan by a part of one goes on (occludedAt), when its glyphs are up
  // to 1 px from where a picture made at the new place would put them (an unturned text's
  // whole px is rounded for the place it was made at) and the depth's edge up to half a px
  // from the photo's, until it is made again. Returns where its block is on ctx (a wash's:
  // {}), null where nothing was drawn.
  function drawOccluded(ctx, made, view) {
    if (made.released) return null;
    const [dx, dy] = panOf(made, view);
    ctx.drawImage(made.canvas, made.x + dx, made.y + dy);
    return moved(made.block, made.x + dx, made.y + dy) ?? {};
  }
  // Drawn of node `id` now: its one before, if another, let go of (a node dragged: one each
  // event).
  function useOccluded(made, id, inUse) {
    const before = occludedOf.get(id);
    if (before && before !== made && !inUse.has(before) && kept.get(before.key) === before) forget(before.key);
    occludedOf.set(id, made);
  }

  // ── Groups that are seen through ──────────────────────────────────────────

  // The context a group's canvas is drawn on, empty, its px ctx's, at `at` (whole px of ctx):
  // the group's own canvas, made of another size only where it has to be. Nothing says any
  // more what it was composed of.
  function groupCanvas(id, { x, y, width, height }, attrs) {
    if (!groupOf.has(id)) groupOf.set(id, { canvas: scratchCanvasWith(attrs, width, height) });
    const group = Object.assign(groupOf.get(id), { key: null, x, y, width, height });
    const { canvas } = group;
    const c = canvas.getContext("2d");
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, width, height);
    c.setTransform(1, 0, 0, 1, -x, -y);
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = "high";
    return c;
  }
  function dropGroup(id) {
    releaseCanvasImage(groupOf.get(id)?.canvas);
    groupOf.delete(id);
  }

  // Past the cap (R5's C6): the pieces and stand-ins kept and their bytes, the smallest
  // margin of a piece drawn in the last compose, and how many of each were made so far
  // (`counts`).
  function piecesStats() {
    const of = (which) => [...kept.values()].filter((entry) => entry[which]);
    const sum = (entries) => entries.reduce((total, entry) => total + entry.bytes, 0);
    const [made, standIns] = [of("piece"), of("standIn")];
    return {
      pieces: made.length, pieceBytes: sum(made), standIns: standIns.length, standInBytes: sum(standIns), margin: last.margin,
      ...(counts && { pieceRasters: counts.pieceRasters, standInRasters: counts.standInRasters }),
    };
  }

  return {
    compose,
    /** What it has done (`counts`: the nodes drawn and the pictures made so far, the
     *  occluded pictures made, and how many times a group's canvas was composed) and holds:
     *  the bytes kept; of the last compose, whether it was settled and over budget, the
     *  stickers it waits for, how many it had yet to make (`queued`: none held), how long
     *  until what waits to be still may be drawn as it is (`stillIn`, ms of `view.now`), and
     *  each node (whether drawn, at what density, behind the subject, from a picture of
     *  before; where its block went on ctx, `box`, and about what place, `at`, ctx px); the
     *  drafts' texts by id; how many of the pictures kept were made before their face had
     *  loaded (`provisional`); how many stickers' paths it holds (`paths`: with a number or a
     *  generation, or waited for at the last compose; a handwriting's is a data: URL of
     *  megabytes). */
    stats: () => ({
      ...(counts && { draws: counts.draws, rasters: counts.rasters, occlusionBuilds: counts.occlusionBuilds, groupComposes: counts.groupComposes }),
      bytes, settled: last.settled, overBudget: last.overBudget, waiting: last.waiting,
      queued: last.queued, stillIn: last.stillIn, nodes: last.nodes, drafts: Object.fromEntries([...drafts].map(([id, { text }]) => [id, text])),
      provisional: [...kept.values()].filter((entry) => entry.provisional).length,
      // Counted when read (a test's): not at each draw.
      get paths() {
        return new Set([...pathIds.keys(), ...generations.keys(), ...last.waiting]).size;
      },
      ...(pieces && piecesStats()),
    }),
    /** What hid the node `id` behind the subject at the last compose: { occlusion,
     *  placement, matrix, clip, width, height }, the occlusion buildDepthOcclusion gives it
     *  and the matrix and clip it is put on the target with, in the target's px (its size
     *  `width` × `height`), whatever its place on ctx, and whether or not any of it fell on
     *  the target (a node wholly past the artboard's edge is hidden by the target's edge,
     *  none of it drawn); null for one composed in front, or none since it was let go of. */
    occlusionOf: (id) => {
      const hid = hidOf.get(id);
      if (!hid) return null;
      const { field, z, feather, ...on } = hid;
      return { occlusion: buildDepthOcclusion(field, z, feather), ...on };
    },
    /** A text typed and not in the document yet (4.3, C5): drawn for the node's words, made
     *  in the next compose whatever its budget, until the document has that text, a compose
     *  has no node of it (C7f), or clearDraft. `from` { dx }: how far across the layout will
     *  move it with those words (a fraction of the target's width; one pinned to its left or
     *  right keeps that edge: EditorOverlay's, doc/boxes.pinnedShift); null: where it is. */
    setDraft: (id, text, from = null) => { drafts.set(id, { text: String(text), from }); },
    /** The draft let go of (Esc, or the text put in the document): the document's text
     *  drawn again. */
    clearDraft: (id) => { drafts.delete(id); },
    /** A sticker's picture has come (decoded): what was drawn of it is made again. Of a path
     *  with no number, nothing: no picture kept is drawn for it (a path is given its number
     *  as it is settled, its picture there; a number is never given again), whether it has
     *  not had one yet (first waited for), or since everything was let go of (a load done
     *  after the editor closed) or since its path was (compose's). */
    pictureLoaded: (path) => {
      if (pathIds.has(path)) generations.set(path, (generations.get(path) ?? 0) + 1);
    },
    /** Fonts have loaded (document.fonts' loadingdone): the pictures made before their face
     *  had, whose face has now, are made again, and no other (a font menu loading its
     *  previews, a face that never loads); drawn from until they are. A node past its cap
     *  measured before then is measured again (its glyph canvas, reach and baselines). */
    fontsLoaded: () => {
      for (const [key, entry] of [...kept]) {
        if (!entry.provisional || !loaded(entry.face)) continue;
        kept.delete(key);
        retired.add(entry);
      }
      for (const [key, geometry] of [...cuts]) if (geometry.face && loaded(geometry.face)) cuts.delete(key);
    },
    /** Everything let go of in the next task, unless it is composed with before (a view
     *  taken down and put up again in one task, React's StrictMode, keeps it). */
    release: () => {
      cancelRelease();
      releasing = setTimeout(() => {
        releasing = null;
        releaseAll();
      }, 0);
    },
    /** Everything let go of now. */
    dispose: () => {
      cancelRelease();
      releaseAll();
    },
  };
}
