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
// compose(ctx, nodes, view): the nodes ({ id, layer }, drawablesOf's, in the order they are
// drawn) on ctx, for a target view.width × view.height px whose (0, 0) is at (view.x,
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
// `view.skip` (a Set of ids) draws a text's background and not its words (the one typed in,
// whose words the editor shows until R5's C5). `view.panning`: the target is being moved (a
// pan), and an occluded picture made where it was at another part of a px is drawn moved by
// whole px, not made again; without it, it is made again where the target is now. stats().nodes[].box is where a node's block
// (a text's lines, a sticker's picture; not turned) was put on ctx, a wash's what it covers.
// `view.cacheStill` (R5's C4b, G3 and G15): while one node changes from compose to compose
// (dragged, resized, turned, retyped in a panel) and nothing else does (no other node, view,
// depth, hold or skip; no pan, draft, font or picture come), the nodes under it are drawn on
// a canvas of their own and those over it on another, once, and each compose after draws
// those two and the node: three pictures, not one a node. Only from a compose that drew each
// of those nodes from its own picture (none stretched, none over budget). Source-over in
// two steps is not always the same 8-bit level as in one where nodes of a part overlap
// see-through, so the stage composes all of it again once the gesture is still (LayerCanvas,
// RESIZE_SETTLE_MS); the file and renderPreviewAt never ask for it.

import { affine } from "../../../../shared/editGeometry.mjs";
import { MAX_CANVAS_EDGE, MAX_CANVAS_PIXELS, releaseCanvasImage, scratchCanvasWith, scrimCoverageRect } from "./canvasHelpers";
import { buildDepthOcclusion, occludeOn } from "./depthProjection";
import { fontLoaded } from "../fontFaces";
import { applyTextCase, fontWeightOf } from "../textState";
import {
  TEXT_RENDERING, beginLayer, drawWash, finishLayer, layerBox, measureText, pictureOf, rasterLayer, textBackgroundBox, textFont,
} from "./layerRaster";

const SHADOW = ["shadow", "shadowX", "shadowY", "shadowBlur", "shadowColor", "shadowOpacity"];
const GLOW = ["glow", "glowColor", "glowOpacity", "glowBlur", "glowIntensity"];

/** What a text's picture is made from: rasterLayer reads these of it and nothing else. */
export const TEXT_KEY = [
  "type", "text", "textCase", "fontFamily", "fontSize", "fontWeight", "bold", "italic", "tracking", "lineHeight", "align",
  "fillMode", "fillColor", "fillOpacity", "gradientFrom", "gradientFromOpacity", "gradientTo", "gradientToOpacity", "gradientAngle",
  "strokeEnabled", "strokeWidth", "strokeColor", "strokeMode", "strokeGradFrom", "strokeGradFromOpacity", "strokeGradTo",
  "strokeGradToOpacity", "strokeGradAngle", "underline", "strikethrough", ...SHADOW, ...GLOW,
];
/** What a sticker's picture is made from, besides the picture itself (its generation). */
export const STICKER_KEY = ["type", "stickerPath", "scale", "outlineWidth", "outlineColor", "outlineOpacity", ...SHADOW, ...GLOW];

// The density a node is drawn at: the target's width, to 1/64 px.
const densityOf = (W) => Math.round(W * 64) / 64;
const bytesOf = (canvas) => (canvas ? canvas.width * canvas.height * 4 : 0);
// Px about the area seen a node not seen is still made in when there is time (for a pan),
// as long as what is kept has room for it with what is seen.
const NEAR = 256;
const near = (v) => Math.round(v * 1e6) / 1e6;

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
const sizeOf = (layer) => (layer.type === "sticker" ? layer.scale ?? 0.4 : layer.fontSize) || 1;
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
// The one node of `next` that changed since `prev` (moved, resized, turned, anything), every
// other the same layer (the same object: usePlacedLayers keeps those whose value did not
// change) in the same order; -1 where there is not exactly one.
function movingOf(prev, next) {
  if (!prev || prev.length !== next.length) return -1;
  let found = -1;
  for (let i = 0; i < next.length; i += 1) {
    if (prev[i].id !== next[i].id) return -1;
    if (prev[i].layer === next[i].layer) continue;
    if (found >= 0) return -1;
    found = i;
  }
  return found;
}
// A part kept (under or over a node moving) drawn on ctx where it was cut from, pixel for
// pixel: on a whole px, not resampled.
function drawPart(ctx, part) {
  const smoothing = ctx.imageSmoothingEnabled;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(part.canvas, part.x, part.y);
  ctx.imageSmoothingEnabled = smoothing;
}
// What a text's face is checked by (isLoaded's arguments).
function faceOf(layer) {
  const weight = fontWeightOf(layer);
  return { text: applyTextCase(layer.text, layer.textCase) || " ", options: { weight, italic: !!layer.italic, family: layer.fontFamily } };
}

/**
 * @param {object} [options]
 *   pictures: Map path → picture (the stickers'), read at each compose
 *   budgetMs: how long a compose makes pictures for (one is made whatever it takes);
 *     Infinity for all of them
 *   maxBytes: what the pictures kept may hold. Past it those used least lately go; where
 *     the nodes seen need more, those furthest from the middle of what is seen are made at
 *     half the density (stats().overBudget). 96 MB (R5's plan, risk 19): at 128 MB the
 *     cache full and the stage's layer canvas (19.6 MB at 1440 × 893, DPR 2) came to more
 *     than G13 allows over C0 (128 MB) zoomed in 16 times; M2's 20 times (62.2 MB) fits
 *   maxSide, maxPixels: a node's picture longer or larger than this is made at the density
 *     it fits at (4.2's 上限) and drawn stretched
 *   isLoaded(text, { weight, italic, family }): whether a text's face has loaded
 *     (fontFaces' fontLoaded); a picture made before it had is made again at
 *     fontsLoaded() once it has
 *   now: the clock
 */
export function createLayerCompositor({
  pictures = new Map(), budgetMs = 6, maxBytes = 96 * 2 ** 20, maxSide = MAX_CANVAS_EDGE, maxPixels = MAX_CANVAS_PIXELS,
  isLoaded = fontLoaded, now = () => performance.now(),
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
  const generations = new Map(); // sticker path → generation
  // Sticker path → a number of its own, what the keys have of it: a handwriting's path is a
  // data: URL of its PNG, megabytes, written into a key at each compose otherwise.
  const pathIds = new Map();
  const drafts = new Map(); // node id → the text typed
  const fields = new WeakMap(); // depth field → a number of its own
  let fieldCount = 0;
  let measuring = null;
  let draws = 0, rasters = 0, occlusionBuilds = 0, bytes = 0, serials = 0;
  let last = { settled: true, overBudget: false, nodes: [], waiting: [], queued: 0 };
  // Whether this compose drew an occluded picture made where the target was at another part
  // of a px (a pan going on): not settled.
  let offPhase = false;
  let releasing = null;
  // A gesture on the stage (view.cacheStill; R5's C4b, G3, G15): the last compose's nodes and
  // what it drew them on (key); while one node changes (dragged, resized, turned), the nodes
  // under it and over it drawn on a canvas each (`still`: { moving, key, under, over,
  // records, drawn }), from which a compose where only it changed again draws them, three
  // pictures and not one a node. Let go of at any other change.
  let lastStill = { key: null, nodes: null };
  let still = null;
  let stillBuilds = 0, stillUses = 0;
  function letGoOfStill() {
    if (!still) return;
    for (const part of [still.under, still.over]) if (part) releaseCanvasImage(part.canvas);
    still = null;
  }

  // ── What is kept ──────────────────────────────────────────────────────────

  function letGo(entry) {
    if (entry.released) return;
    entry.released = true;
    const canvases = entry.occluded ? [entry.canvas] : [entry.raster.picture, entry.raster.below];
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
    letGoOfStill();
    lastStill = { key: null, nodes: null };
    for (const key of [...kept.keys()]) forget(key);
    for (const entry of [...retired]) drop(entry);
    lastOf.clear();
    occludedOf.clear();
    hidOf.clear();
    caps.clear();
    pathIds.clear();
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
    if (!pathIds.has(path)) pathIds.set(path, pathIds.size + 1);
    return pathIds.get(path);
  }
  // A node's content fields, its sticker's path by its number; `but` left out.
  function contentOf(layer, but = null) {
    const sticker = layer.type === "sticker";
    const fields = sticker ? STICKER_KEY : TEXT_KEY;
    return fields.map((field) => (field === but ? 0 : field === "stickerPath" ? pathId(layer.stickerPath) : layer[field] ?? null));
  }
  const generationOf = (layer) => (layer.type === "sticker" ? generations.get(layer.stickerPath) ?? 0 : 0);
  function keyOf(layer, W) {
    return JSON.stringify([contentOf(layer), densityOf(W), generationOf(layer)]);
  }
  // What a node looks like but for its size (a text's font size, a sticker's scale) and the
  // density: what a picture held is drawn stretched for (a resize, a zoom), and not for more.
  function lookOf(layer) {
    return JSON.stringify([contentOf(layer, layer.type === "sticker" ? "scale" : "fontSize"), generationOf(layer)]);
  }
  function fieldId(field) {
    if (!fields.has(field)) fields.set(field, ++fieldCount);
    return fields.get(field);
  }
  // What the nodes are drawn on, for the parts kept while one changes (still): the target's
  // place and size, the area on ctx, the kind of canvas, the depth, the text typed in and
  // the nodes held.
  function stillKeyOf(view, area, skip, hold) {
    const { depth } = view;
    return JSON.stringify([view.x, view.y, view.width, view.height, area.x, area.y, area.width, area.height, !!view.attrs?.willReadFrequently,
      depth ? [fieldId(depth.field), depth.feather ?? 0, depth.matrix.slice(0, 6).map(near), depth.clip ?? null, depth.placement?.slice(0, 6).map(near) ?? null] : null,
      skip ? [...skip] : null, hold ? [...hold].sort() : null]);
  }
  // An occluded picture's (4.5): what it is a picture of (the node's picture, by the number
  // it was made with: one made again, or one of before drawn stretched, is another; or a
  // wash), all the node's fields but its id (its place, turn, opacity, background), the
  // target's size and the depth that hides it. Not where the target is on ctx: a pan by whole
  // px is drawn from it, made again never (the plan's 4.5; its 180 #12, e2e 184 here, and
  // 131 hold occlusionBuilds over a pan), moved by the pan (drawOccluded); one by a part of
  // a px is too while it goes on, and made again once it is over (occludedAt).
  function occludedKeyOf(of, layer, view) {
    const { id: _id, stickerPath, ...placed } = layer;
    const { depth } = view;
    return JSON.stringify(["occluded", of, placed, pathId(stickerPath), view.width, view.height, fieldId(depth.field), depth.feather ?? 0,
      depth.matrix.slice(0, 6).map(near), depth.clip ?? null, depth.placement?.slice(0, 6).map(near) ?? null]);
  }

  // ── Measuring ─────────────────────────────────────────────────────────────

  // What rasterLayer takes of the target, without the target: a text measured on a canvas
  // of the compositor's, set as beginLayer sets the target.
  function headOf(layer, W) {
    if (layer.type === "sticker") return {};
    measuring ??= { canvas: document.createElement("canvas"), font: null, spacing: null };
    const ctx = measuring.canvas.getContext("2d");
    const { fontSize, font, letterSpacing } = textFont(layer, W);
    if (measuring.font !== font) ctx.font = measuring.font = font;
    if ("textRendering" in ctx && ctx.textRendering !== TEXT_RENDERING) ctx.textRendering = TEXT_RENDERING;
    if ("letterSpacing" in ctx && measuring.spacing !== letterSpacing) ctx.letterSpacing = measuring.spacing = letterSpacing;
    return { font: ctx.font, letterSpacing, measured: measureText(ctx, layer, fontSize) };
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

  // ── compose ───────────────────────────────────────────────────────────────

  function compose(ctx, nodes, given) {
    cancelRelease();
    const start = now();
    offPhase = false;
    const attrs = ctx.getContextAttributes?.();
    const view = { x: 0, y: 0, depth: null, ...given, attrs };
    const area = given.area ?? { x: view.x, y: view.y, width: view.width, height: view.height };
    const middle = { x: area.x + area.width / 2, y: area.y + area.height / 2, width: 0, height: 0 };
    const behind = (layer) => !!view.depth && layer.zPosition != null && layer.zPosition < 1;
    const holds = given.hold === true ? () => true : given.hold ? (id) => given.hold.has(id) : () => false;
    // Held: one that has a picture from before, of what it looks like now but for its size,
    // is drawn from that, none made.
    const held = (item) => {
      if (!holds(item.id)) return false;
      const had = lastOf.get(item.id);
      return !!had && !had.released && had.look === lookOf(item.layer);
    };
    const skip = given.skip ?? null;
    // A draft the document has caught up with is let go of (4.3): drawn from the plan.
    for (const { id, layer } of nodes) if (drafts.has(id) && drafts.get(id) === layer.text) drafts.delete(id);

    const waiting = [];
    // One node changed since the last compose, and nothing else did (view.cacheStill): the
    // others drawn from the pictures of them kept (still), once there are. Not while all is
    // held (a zoom), panned, or typed in on the canvas (a draft).
    const stillKey = given.cacheStill && given.hold !== true && !given.panning && !drafts.size ? stillKeyOf(view, area, skip, given.hold) : null;
    const moving = stillKey && stillKey === lastStill.key ? movingOf(lastStill.nodes, nodes) : -1;
    lastStill = { key: stillKey, nodes: stillKey ? nodes : null };
    if (moving >= 0 && still?.moving === moving && still.key === stillKey) return drawStill(moving);
    letGoOfStill();

    const items = nodes.map(itemOf);
    const drawable = items.filter((item) => !item.wash && !item.missing && !item.skipped);

    // Over what may be kept: the nodes seen furthest from the middle at half the density,
    // until what is seen fits.
    const seen = drawable.filter((item) => item.seen);
    let wanted = seen.reduce((sum, item) => sum + item.bytes, 0);
    let overBudget = false;
    for (const item of [...seen].sort((a, b) => apart(b.box, middle) - apart(a.box, middle))) {
      if (wanted <= maxBytes) break;
      wanted -= item.bytes;
      settle(item, item.W / 2);
      wanted += item.bytes;
      overBudget = true;
    }

    // Those near, nearest the middle first, as long as what is kept has room for them with
    // what is seen (by the bytes each would take at this density, as it is made or not:
    // the same each compose). One past that is not made, and what it has may go: made, it
    // would push out what is wanted and be made again at the next compose (a drag's), and
    // the next frame's (the queue never empty).
    let room = maxBytes - wanted;
    const nearBy = drawable.filter((item) => !item.seen && apart(item.box, area) <= NEAR)
      .sort((a, b) => apart(a.box, middle) - apart(b.box, middle));
    for (const item of nearBy) {
      if (item.estimate > room) continue;
      room -= item.estimate;
      item.near = true;
    }
    // What is not made yet: those seen first, then those near, nearest the middle first.
    const queue = drawable.filter((item) => !item.entry && (item.seen || item.near) && !held(item))
      .sort((a, b) => (b.seen - a.seen) || (apart(a.box, middle) - apart(b.box, middle)));
    let made = 0;
    for (const item of queue) {
      if (made > 0 && now() - start >= budgetMs) break;
      // Two nodes of the same content: one picture.
      item.entry = touch(item.key) ?? make(item, view.attrs);
      made += 1;
    }

    // Drawn in order: a wash whole; a node from its picture, or from the one it had,
    // stretched; one behind the subject through its occluded picture. Where one node moved
    // (`moving`), those under it are drawn on a canvas of their own and those over it on
    // another, kept for the next compose of the same move (drawStill).
    const inUse = new Set();
    const report = [];
    hidOf.clear();
    const parts = moving >= 0 ? { under: partOf(items.slice(0, moving)), over: partOf(items.slice(moving + 1)) } : null;
    for (const [i, item] of items.entries()) {
      if (parts && i === moving && parts.under) drawPart(ctx, parts.under);
      const on = !parts || i === moving ? ctx : (i < moving ? parts.under : parts.over)?.ctx ?? ctx;
      const record = drawItem(on, item, inUse);
      report.push(record);
      if (record.drawn) draws += 1;
    }
    if (parts?.over) drawPart(ctx, parts.over);
    // What was retired and not drawn from now; then, past maxBytes, those used least lately
    // first, none of those drawn now nor those near that it has room for.
    for (const entry of [...retired]) if (!inUse.has(entry)) drop(entry);
    for (const item of drawable) if (item.near && item.entry) inUse.add(item.entry);
    for (const [key, entry] of kept) {
      if (bytes <= maxBytes) break;
      if (!inUse.has(entry)) forget(key);
    }
    // Settled: every node seen drawn from its own picture, at the density it is given (its
    // own, half that over budget, or the cap's), and no sticker waited for.
    const settled = !waiting.length && seen.every((item) => item.entry) && !offPhase;
    last = { settled, overBudget, nodes: report, waiting, queued: queue.length - made };
    // The parts kept where each node in them was drawn from its own picture (none held, none
    // stretched from one of before, none left to make, nothing over budget): the node that
    // changed may be held, or wait to be made.
    const exact = parts && !waiting.length && !offPhase && !overBudget
      && items.every((item, i) => i === moving || !item.seen || item.missing || item.wash || item.skipped || !!item.entry);
    if (exact) {
      still = { moving, key: stillKey, ...parts, records: report, drawn: report.filter((record, i) => i !== moving && record.drawn).length };
      stillBuilds += 1;
    } else if (parts) {
      for (const part of [parts.under, parts.over]) if (part) releaseCanvasImage(part.canvas);
    }
    return { draws, rasters, settled };

    // A node of `nodes` as compose draws it: where it is on the target, its picture (settle),
    // or a wash, a text typed in (skipped), a sticker whose picture has not come (missing).
    function itemOf({ id, layer: of }) {
      const text = of.type !== "overlay" && of.type !== "sticker";
      const layer = text && drafts.has(id) ? { ...of, text: drafts.get(id) } : of;
      if (layer.type === "overlay") return { id, layer, wash: true };
      const item = { id, layer, at: [view.x + layer.x * view.width, view.y + layer.y * view.height] };
      if (text && skip?.has(id)) return { ...item, skipped: true };
      if (layer.type === "sticker") {
        item.picture = pictureOf(layer, pictures);
        if (!item.picture) {
          if (layer.stickerPath && !pictures.get(layer.stickerPath)?.complete) waiting.push(layer.stickerPath);
          return { ...item, missing: true };
        }
      }
      settle(item, view.width);
      return item;
    }

    // An item drawn on `on` (the target, or a part of it: drawn in the target's px); what
    // stats() says of it.
    function drawItem(on, item, inUse) {
      const record = { id: item.id, drawn: false, occluded: behind(item.layer) };
      if (record.occluded && !item.skipped) hidOf.set(item.id, hiddenBy(item.layer, view));
      if (item.wash) {
        if (!record.occluded) drawWashAt(on, item.layer, view);
        record.drawn = !record.occluded || occludedWash(on, item, view, inUse);
        if (record.drawn) record.box = washBox(item.layer, view);
      } else if (item.skipped) {
        // Its background, as the file draws it (beginLayer), and not its words.
        Object.assign(record, { occluded: false, skipped: true });
        beginLayer(on, item.layer, view.width, item.at[0], item.at[1]);
        on.restore();
      } else {
        const had = lastOf.get(item.id);
        const entry = item.entry ?? (had && !had.released ? had : null);
        Object.assign(record, { density: entry?.W ?? null, stale: !item.entry });
        if (!entry || item.missing || !item.seen) return record;
        inUse.add(entry);
        if (item.entry) lastOf.set(item.id, item.entry);
        if (record.occluded) {
          const box = occludedNode(on, item, entry, view, inUse);
          record.drawn = !!box;
          if (box) record.box = box;
        } else {
          record.box = place(on, item, entry, view.width, item.at);
          record.drawn = true;
        }
      }
      return record;
    }

    // A canvas for `range` (items under or over the one moving), as much of the target's
    // area as they may draw on: a node's box on ctx (its picture's, effects and background
    // with it, the occluded picture's within a px of it), a wash's target, all the area for a
    // text typed in or one drawn from a picture of before (stretched); null where none draws.
    function partOf(range) {
      let box = null;
      for (const item of range) {
        let reach;
        if (item.wash) reach = { x: view.x, y: view.y, width: view.width, height: view.height };
        else if (item.skipped || (!item.entry && item.seen)) reach = area;
        else if (item.missing || !item.seen) continue;
        else reach = item.box;
        box = box ? union(box, reach) : reach;
      }
      if (!box) return null;
      const [x0, y0, x1, y1] = meet(pxAbout(box, 2), pxAbout(area, 0));
      if (x1 <= x0 || y1 <= y0) return null;
      const canvas = scratchCanvasWith(view.attrs, x1 - x0, y1 - y0);
      const on = canvas.getContext("2d");
      on.translate(-x0, -y0);
      return { canvas, ctx: on, x: x0, y: y0 };
    }

    // The target drawn from the parts kept (still) and the node `moving` alone, as a full
    // compose draws it: from its picture, made now if it has none and is not held (one is
    // made whatever the budget), or from the one it had, stretched, while held. Past
    // maxBytes, what was used least lately goes, not the picture drawn now.
    function drawStill(at) {
      const item = itemOf(nodes[at]);
      const drawable = !item.wash && !item.missing && !item.skipped;
      if (drawable && item.seen && !item.entry && !held(item)) item.entry = touch(item.key) ?? make(item, view.attrs);
      const inUse = new Set();
      if (still.under) drawPart(ctx, still.under);
      const record = drawItem(ctx, item, inUse);
      if (still.over) drawPart(ctx, still.over);
      if (!record.occluded || item.skipped) hidOf.delete(item.id);
      for (const [key, entry] of kept) {
        if (bytes <= maxBytes) break;
        if (!inUse.has(entry)) forget(key);
      }
      const report = still.records.slice();
      report[at] = record;
      draws += still.drawn + (record.drawn ? 1 : 0);
      stillUses += 1;
      const settled = !offPhase && !waiting.length && (!drawable || !item.seen || !!item.entry);
      last = { settled, overBudget: false, nodes: report, waiting, queued: 0 };
      return { draws, rasters, settled, still: true };
    }

    // The density an item is made at (`W`, or the cap's where its picture would be past
    // it), its key, its picture if kept, where it draws on ctx, its bytes, whether seen.
    function settle(item, W) {
      const { layer } = item;
      let key = keyOf(layer, W);
      if (caps.has(key)) {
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
    rasters += 1;
    // A text made before its face had loaded: made again at fontsLoaded once it has.
    const face = layer.type !== "sticker" ? faceOf(layer) : null;
    const provisional = !!face && !loaded(face);
    return keep(item.key, {
      serial: ++serials, raster, W, extent, measured: head.measured ?? null, provisional, face: provisional ? face : null, look: lookOf(layer),
      bytes: bytesOf(raster.picture) + bytesOf(raster.below), released: false,
      size: sizeOf(layer), block: blockOf(layer, W, head.measured, item.picture),
    });
  }
  // A node's block about its place at W, before it is turned: a text's lines (their middle
  // on the place, layerRaster's textGeometry), a sticker's picture.
  function blockOf(layer, W, measured, picture) {
    if (layer.type === "sticker") {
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
    const { layer } = item;
    const stretch = stretchFor(entry, layer, width);
    const own = entry === item.entry && stretch === 1;
    beginLayer(ctx, layer, width, at[0], at[1], { measured: own ? entry.measured : null });
    const corner = finishLayer(ctx, entry.raster, layer, at[0], at[1], { stretch });
    const { block, raster } = entry;
    const [dx, dy] = [corner.x - raster.at.x, corner.y - raster.at.y];
    return { x: at[0] + (block.x + dx) * stretch, y: at[1] + (block.y + dy) * stretch, width: block.width * stretch, height: block.height * stretch };
  }
  // What a wash covers on ctx (scrimCoverageRect of its box), not turned.
  function washBox(layer, view) {
    const r = layer.overlayRect || { x: 0, y: 0, width: 1, height: 1 };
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

  // A node behind the subject, on a canvas the size of its box on ctx (past the target too),
  // what the depth hides of it taken away there as paintLayers does on one the target's
  // size; kept, and drawn on ctx on a whole px. From its own picture, or from the one it
  // had, stretched (a zoom, its content changed): placed there as on the target, the
  // canvas as large as what that draws.
  function occludedNode(ctx, item, entry, view, inUse) {
    const { layer } = item;
    const box = entry === item.entry ? item.box
      : union(item.box, onCtxAt(entry.extent, stretchFor(entry, layer, view.width), item.at, layer.rotation));
    const okey = occludedKeyOf(entry.serial, layer, view);
    const made = occludedAt(okey, view, box) ?? buildOccluded(box, view, layer, okey, (c, ox, oy) => (
      place(c, item, entry, view.width, [ox + layer.x * view.width, oy + layer.y * view.height])
    ));
    return drawOccluded(ctx, made, view, item.id, inUse);
  }
  function occludedWash(ctx, item, view, inUse) {
    const { layer } = item;
    const r = layer.overlayRect || { x: 0, y: 0, width: 1, height: 1 };
    const [w, h] = [r.width * view.width, r.height * view.height];
    const centre = [view.x + r.x * view.width + w / 2, view.y + r.y * view.height + h / 2];
    const box = onCtx({ x: -w / 2 - 1, y: -h / 2 - 1, width: w + 2, height: h + 2 }, centre, layer.rotation);
    const okey = occludedKeyOf("wash", layer, view);
    const made = occludedAt(okey, view, box) ?? buildOccluded(box, view, layer, okey, (c, ox, oy) => {
      c.save();
      c.translate(ox, oy);
      drawWash(c, layer, view.width, view.height);
      c.restore();
      return null;
    });
    return !!drawOccluded(ctx, made, view, item.id, inUse);
  }
  // The occluded picture kept for `okey`, if it can be drawn where the target is now: made
  // where the target was at the same part of a px (to 1/64), so that the pan moves it by
  // whole px, its glyphs and the depth's edge where a picture made now would have them; or
  // at another while a pan goes on (`view.panning`, which then is not settled). One cut
  // (buildOccluded) only while it still has what of `box` (the node's on ctx now) is on ctx.
  // Else none, the one kept let go of, to be made again.
  function occludedAt(okey, view, box) {
    const made = touch(okey);
    if (!made) return null;
    const part = (v) => {
      const f = ((v % 1) + 1) % 1;
      return Math.min(f, 1 - f);
    };
    if (covers(made, view, box) && part(view.x - made.from[0]) <= 1 / 64 && part(view.y - made.from[1]) <= 1 / 64) return made;
    if (view.panning) {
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
      field: depth.field, z: layer.zPosition, feather: depth.feather ?? 0, placement: depth.placement, matrix: depth.matrix,
      clip: depth.clip ?? null, width, height,
    };
  }
  // What is on ctx: `view.area`, or the target.
  const areaOf = (view) => view.area ?? { x: view.x, y: view.y, width: view.width, height: view.height };
  // A box and `by` px about it, on whole px: [x0, y0, x1, y1].
  const pxAbout = (r, by) => [Math.floor(r.x - by), Math.floor(r.y - by), Math.ceil(r.x + r.width + by), Math.ceil(r.y + r.height + by)];
  const meet = (a, b) => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
  // Whether an occluded picture, drawn where the target is now (drawOccluded's place), has
  // what of `box` is on ctx: one not cut has all of it.
  function covers(made, view, box) {
    if (!made.cut) return true;
    const [x, y] = [made.x + Math.round(view.x - made.from[0]), made.y + Math.round(view.y - made.from[1])];
    const [x0, y0, x1, y1] = meet(pxAbout(box, 1), pxAbout(areaOf(view), 0));
    return x1 <= x0 || y1 <= y0 || (x0 >= x && y0 >= y && x1 <= x + made.width && y1 <= y + made.height);
  }
  // On a canvas of its box and a px about it, past the target too: a part dragged off the
  // artboard is seen (the owner's 甲2), and nothing hides it there (the depth is the photo's).
  // A box too large to make whole (past maxSide or maxPixels, as a node's picture) is cut to
  // what is on ctx (`view.area`) and NEAR px about it, or to what is on ctx where that is too
  // large still (ctx is as large); such a picture is drawn again while what of the node is on ctx is in it
  // (occludedAt: a pan of less than NEAR px), and made again once it is not.
  function buildOccluded(box, view, layer, okey, drawOn) {
    const whole = pxAbout(box, 1);
    const large = ([x0, y0, x1, y1]) => x1 - x0 > maxSide || y1 - y0 > maxSide || (x1 - x0) * (y1 - y0) > maxPixels;
    const cut = large(whole);
    let [x0, y0, x1, y1] = whole;
    if (cut) {
      const area = areaOf(view);
      const aboutArea = meet(whole, pxAbout(area, NEAR));
      [x0, y0, x1, y1] = large(aboutArea) ? meet(whole, pxAbout(area, 0)) : aboutArea;
    }
    if (x1 <= x0 || y1 <= y0) return null;
    const canvas = scratchCanvasWith(view.attrs, x1 - x0, y1 - y0);
    const c = canvas.getContext("2d");
    // The target's (0, 0) on it.
    const [ox, oy] = [view.x - x0, view.y - y0];
    const block = drawOn(c, ox, oy);
    const hid = hiddenBy(layer, view);
    occludeOn(c, hid, ox, oy);
    occlusionBuilds += 1;
    return keep(okey, {
      occluded: true, key: okey, canvas, x: x0, y: y0, width: x1 - x0, height: y1 - y0, from: [view.x, view.y], cut, block, bytes: bytesOf(canvas), released: false,
    });
  }
  // Where it was made, moved as far as the target has moved on ctx since, to a whole px: by
  // whole px but while a pan by a part of one goes on (occludedAt), when its glyphs are up
  // to 1 px from where a picture made at the new place would put them (an unturned text's
  // whole px is rounded for the place it was made at) and the depth's edge up to half a px
  // from the photo's, until it is made again. The node's one before, if another, let go of
  // (a node dragged: one each event). Returns where its block is on ctx (a wash's: {}), null
  // where nothing was drawn.
  function drawOccluded(ctx, made, view, id, inUse) {
    if (!made || made.released) return null;
    const [x, y] = [made.x + Math.round(view.x - made.from[0]), made.y + Math.round(view.y - made.from[1])];
    ctx.drawImage(made.canvas, x, y);
    const before = occludedOf.get(id);
    if (before && before !== made && !inUse.has(before) && kept.get(before.key) === before) forget(before.key);
    occludedOf.set(id, made);
    inUse.add(made);
    return moved(made.block, x, y) ?? {};
  }

  return {
    compose,
    /** What it has done and holds: the nodes drawn and the pictures made so far, the
     *  occluded pictures made, the bytes kept; of the last compose, whether it was settled
     *  and over budget, the stickers it waits for, how many it had yet to make (`queued`:
     *  none held), and each node (whether drawn, at what density, behind the subject, from a
     *  picture of before, skipped; where its block went on ctx, `box`); the drafts; how many
     *  of the pictures kept were made before their face had loaded (`provisional`). */
    stats: () => ({
      draws, rasters, occlusionBuilds, bytes, stillBuilds, stillUses, settled: last.settled, overBudget: last.overBudget, waiting: last.waiting,
      queued: last.queued, nodes: last.nodes, drafts: Object.fromEntries(drafts),
      provisional: [...kept.values()].filter((entry) => entry.provisional).length,
    }),
    /** What hid the node `id` behind the subject at the last compose: { occlusion,
     *  placement, matrix, clip, width, height }, the occlusion buildDepthOcclusion gives it
     *  and the matrix and clip it is put on the target with, in the target's px (its size
     *  `width` × `height`), whatever its place on ctx, and whether or not any of it fell on
     *  the target (a node wholly past the artboard's edge is hidden by the target's edge,
     *  none of it drawn); null for one composed in front, typed in, or none since it was
     *  let go of. */
    occlusionOf: (id) => {
      const hid = hidOf.get(id);
      if (!hid) return null;
      const { field, z, feather, ...on } = hid;
      return { occlusion: buildDepthOcclusion(field, z, feather), ...on };
    },
    /** A text typed and not in the document yet (4.3, C5): drawn in the node's place. */
    setDraft: (id, text) => { letGoOfStill(); drafts.set(id, String(text)); },
    /** The draft let go of (Esc, or the text put in the document): the document's text
     *  drawn again. */
    clearDraft: (id) => { letGoOfStill(); drafts.delete(id); },
    /** A sticker's picture has come (decoded): what was drawn of it is made again. */
    pictureLoaded: (path) => { letGoOfStill(); generations.set(path, (generations.get(path) ?? 0) + 1); },
    /** Fonts have loaded (document.fonts' loadingdone): the pictures made before their face
     *  had, whose face has now, are made again, and no other (a font menu loading its
     *  previews, a face that never loads); drawn from until they are. */
    fontsLoaded: () => {
      letGoOfStill();
      for (const [key, entry] of [...kept]) {
        if (!entry.provisional || !loaded(entry.face)) continue;
        kept.delete(key);
        retired.add(entry);
      }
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
