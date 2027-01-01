// The editor's document: one JSON value for everything an edit is made of — the
// photos it uses, the templates it applied, and one artboard with its tree of
// layers. docs/edit-document.md, section 3, has the shape of every part.
//
// Lengths on the artboard are in R, the short edge of the photo's content;
// sizes of what is attached to a photo are 1/1920 of its width. Nothing in a
// document depends on the rendition's pixels or on the window.
//
// Plain ESM with no DOM, like the three it imports: Vite bundles it into the
// renderer (its tables are marked pure, so only those that are used) and
// the main process can require() it. Laying a document out
// needs text measured and images loaded, so it is not here.

import { aspectSides } from "./aspectRatios.mjs";
import { cropExtent, cropFits, d4Dims, stableHash } from "./editGeometry.mjs";
import { DEFAULT_QUALITY } from "./saveQuality.mjs";

export { stableHash };

export const DOC_SCHEMA = "afterframe.edit";
export const DOC_VERSION = 2; // 1 is editorState and its layers, which were never written anywhere
export const PROCESS_VERSION = 1; // what a layer's adjustments look like, section 3.6
// A picture added to the photo that is cropped, graded or has round corners says it is of this
// one: an app that only draws the photo so opens the edit to look at, and draws none of it wrong.
export const EDITED_PICTURE_PROCESS = 2;
export const DEFAULT_FEATHER = 0.08; // a depth mask's softness until the user changes it
export const HANDWRITING_MATTE = /* @__PURE__ */ deepFreeze({ noiseCut: 18, gain: 1.1, alphaFloor: 8 }); // render/handwritingMatte.js

export const DEFAULT_GEOMETRY = /* @__PURE__ */ deepFreeze({
  orient: { q: 0, flop: false },
  angle: 0,
  crop: { cx: 0.5, cy: 0.5, w: 1, h: 1 },
  aspect: "free",
  customAspect: null,
  overflow: false,
  warp: null,
});

// Where in the pipeline each adjustment runs, the newest version of its
// parameters this app knows, and whether it draws it. The ones it does not are
// registered so that adding one later changes nothing about the format; until
// then a document with one is read-only and none is ever written.
// `capability`: the flag (capabilities.mjs) a platform without it declares false;
// `onRaw`: the same for it on a RAW itself.
export const ADJUSTMENT_KINDS = /* @__PURE__ */ deepFreeze({
  "white-balance": { slot: 2, v: 1, implemented: false },
  exposure: { slot: 2, v: 1, implemented: false },
  tone: { slot: 3, v: 1, implemented: false },
  curve: { slot: 3, v: 1, implemented: false },
  hsl: { slot: 4, v: 1, implemented: false },
  lut: { slot: 5, v: 1, implemented: true, capability: "lut", onRaw: "lutRaw" },
  vignette: { slot: 6, v: 1, implemented: false },
  grain: { slot: 6, v: 1, implemented: false },
  sharpen: { slot: 6, v: 1, implemented: false },
});

export const MASK_KINDS = /* @__PURE__ */ deepFreeze({
  depth: { v: 1, implemented: true, capability: "depth" },
  subject: { v: 1, implemented: false },
  linear: { v: 1, implemented: false },
  radial: { v: 1, implemented: false },
  brush: { v: 1, implemented: false },
});

export const SOURCE_KINDS = /* @__PURE__ */ Object.freeze([
  "source", // one of the document's `sources`: a photo of the library
  "asset", // a file in <catalog>/edit-assets
  "brand-logo", "mockup", // shipped with the app
  // In a session only; saving a recipe copies them and makes them "asset".
  "blob", "library", "file", "personal-logo",
]);

/** The photo itself among a document's `sources`, whatever else is there: every other one is a
 *  picture made of it, and is named in the photo's `sourceVersions`, which this one is not. */
export const SOURCE_ID = "s1";
/** How such a picture was made: by a repaint, or of the photo with what was on it (a new
 *  version of it that is edited on). */
const SOURCE_VIAS = /* @__PURE__ */ Object.freeze(["repaint", "flatten"]);

export const BUILTIN_FRAME_FORMAT = "frame-builtin@1";
export const USER_FRAME_FORMAT = "frame-user@1";
const COLLAGE_FORMAT = "collage@1";
const FRAME_FORMATS = [BUILTIN_FRAME_FORMAT, USER_FRAME_FORMAT];
// The list a template's `def` is made of, by its format.
const TEMPLATE_PARTS = /* @__PURE__ */ Object.freeze({ [BUILTIN_FRAME_FORMAT]: "elements", [USER_FRAME_FORMAT]: "layers", [COLLAGE_FORMAT]: "cells" });
export const COMPONENT_FORMATS = /* @__PURE__ */ Object.freeze(/* @__PURE__ */ Object.keys(TEMPLATE_PARTS));
const GROUP_KINDS = /* @__PURE__ */ Object.freeze(["group", "clip"]);
// A wash covers what it is in (the photo, or the artboard) and is of no size; the others are
// put somewhere as a text and a picture are, and are as large as they say (docs/edit-document.md 3.7).
const WASH = "wash";
// A line has a length and is as thick as its stroke: it has nothing inside.
export const LINE_KINDS = /* @__PURE__ */ Object.freeze(["line", "arrow"]);
export const SHAPE_KINDS = /* @__PURE__ */ Object.freeze([WASH, "rect", "ellipse", "triangle", "polygon", "star", ...LINE_KINDS]);
// How many corners a polygon has, and a star points: the panel goes as far.
export const SHAPE_CORNERS = /* @__PURE__ */ Object.freeze([3, 60]);
const SLICE_KINDS = /* @__PURE__ */ Object.freeze(["row"]);
// The ratios a slice may be given by name (the split tool's presets); "custom" is
// one of `custom`'s own.
export const SLICE_ASPECT_KEYS = /* @__PURE__ */ Object.freeze(["1:1", "3:4", "2:3", "9:16", "4:5"]);
export const CUSTOM_SLICE_ASPECT = "custom";
/** The least and the most of a custom ratio's sides, and of the panels. */
export const SLICE_SIDES = /* @__PURE__ */ Object.freeze([1, 100]);
export const SLICE_COUNTS = /* @__PURE__ */ Object.freeze([2, 10]);

// What a text layer's binding can name (frameRender.resolveTokens, formatExif).
export const BIND_TOKENS = /* @__PURE__ */ Object.freeze(["camera_model", "lens_model", "date", "author"]);
export const BIND_EXIF_FIELDS = /* @__PURE__ */ Object.freeze(["focal", "aperture", "shutter", "iso"]);

const NODE_TYPES = ["image", "text", "shape", "group", "instance"];
const ADJUSTMENT_LAYER = "adjustment"; // registered: a layer adjusting what is under it, not made yet
const SIZE_MODES = ["hug", "fixed"];
const FILL_KINDS = ["solid", "gradient", "derived"];
const DERIVED_MODES = ["blur", "palette"];
const ENCODE_FORMATS = [null, "jpeg", "png", "webp"];
const SCALE_MODES = ["native", "width", "long-edge", "factor"];
const FITS = ["crop", "fill"];
const MATTE_KINDS = ["luminance"];
const NO_PAD = { top: 0, right: 0, bottom: 0, left: 0 };
// The sides of a photo, each with an inner border as wide as it likes (style.innerBorderWidths),
// in the order they are written in.
export const PHOTO_SIDES = /* @__PURE__ */ Object.freeze(["top", "right", "bottom", "left"]);

// Layers nest about four deep. Nothing is read further down than this, where a
// document not made here could take more stack than there is.
const MAX_DEPTH = 100;

/** How often a layer's glow is drawn over itself, at most: each is a blur of all of the
 *  layer (render/layerShadows.js). The slider goes as far. */
export const MAX_GLOWS = 4;

// The sizes in a layer's style, all in one unit: 1/1920 of the width of what the
// layer is laid out on (a photo it is attached to), or of R on the artboard. An
// image's own size is `scale`, `width` or `height`, and its outline is in pixels
// of its picture, so neither is here; a shape's own size is. Whatever moves a layer from
// one basis to another reads this one table, by sizeFieldsOf, a stored template's layers too
// (src/components/editor/layerSizeFields.js).
export const LAYER_SIZE_FIELDS = /* @__PURE__ */ deepFreeze({
  text: ["fontSize", "strokeWidth", "shadowX", "shadowY", "shadowBlur", "glowBlur"],
  image: ["shadowX", "shadowY", "shadowBlur", "glowBlur"],
  shape: ["width", "height", "cornerRadius", "strokeWidth", "shadowX", "shadowY", "shadowBlur"],
});
// What a kind of shape has not: a line's height is its stroke's, and an ellipse has no corners.
const NOT_OF_A_LINE = ["height", "cornerRadius"];
const NOT_OF_AN_ELLIPSE = ["cornerRadius"];

/** Whether a node is a wash: a shape that covers what it is in, and has no place, size or
 *  outline of its own. (One of a kind this app does not know is taken for one, as it was
 *  before there were others: a document with it is only shown.) */
export const isWash = (node) => node?.type === "shape" && !isShape(node);

/** Whether a node is a shape put somewhere: a rectangle, an ellipse, a line. A wash is none. */
export const isShape = (node) => node?.type === "shape" && node.shape !== WASH && SHAPE_KINDS.includes(node.shape);

/** Whether a node is a line, with an arrow's head or without. */
export const isLine = (node) => node?.type === "shape" && LINE_KINDS.includes(node.shape);

/** Whether a node is a picture put on the photo or on the artboard, which can be cropped, graded
 *  and rounded as the photo is: no photo, no logo and no handwriting. */
export const isAddedPicture = (node) => node?.type === "image" && !!node.source
  && !["source", "brand-logo", "personal-logo"].includes(node.source.kind) && node.generation?.kind !== "handwriting";

/** The sizes a node has (LAYER_SIZE_FIELDS): none for a wash, a group or a frame. */
export function sizeFieldsOf(node) {
  if (node?.type !== "shape") return own(LAYER_SIZE_FIELDS, node?.type) ?? [];
  if (!isShape(node)) return [];
  const not = isLine(node) ? NOT_OF_A_LINE : node.shape === "ellipse" ? NOT_OF_AN_ELLIPSE : [];
  return LAYER_SIZE_FIELDS.shape.filter((field) => !not.includes(field));
}

export function deepFreeze(value) {
  for (const member of Object.values(value)) if (isObject(member)) deepFreeze(member);
  return Object.freeze(value);
}

function isObject(value) {
  return value !== null && typeof value === "object";
}

const isPlain = (value) => isObject(value) && !Array.isArray(value);
// An id is looked up in tables that are plain objects, which have members of
// their own ("constructor").
export const isSoundId = (id) => typeof id === "string" && id !== "" && !(id in Object.prototype);
const list = (value) => (Array.isArray(value) ? value : []);
const own = (object, key) => (isPlain(object) && typeof key === "string" && Object.hasOwn(object, key) ? object[key] : undefined);
// Newer than what this app knows. A version that is no number could be anything.
const isNewer = (version, known) => version != null && !(typeof version === "number" && version <= known);

// `value` with what it leaves out (or has as null) from `defaults`. What is not
// an object has nowhere to put them, and stays what it is.
function filled(defaults, value) {
  if (value == null) return { ...defaults };
  if (!isPlain(value)) return value;
  const missing = Object.entries(defaults).filter(([key]) => value[key] == null);
  return { ...value, ...Object.fromEntries(missing) };
}

// ── Making parts ─────────────────────────────────────────────────────────────
// Each takes what is known and fills in the rest; anything else it is given
// stays on it.

export function createDoc(patch = {}) {
  return {
    ...filled({ schema: DOC_SCHEMA, version: DOC_VERSION, sources: {}, components: {}, artboards: [] }, patch),
    encode: filled({ format: null, quality: DEFAULT_QUALITY }, patch.encode),
  };
}

export function createArtboard(patch = {}) {
  const size = filled({ mode: "hug" }, patch.size);
  const output = filled({}, patch.export);
  return {
    ...filled({ name: null, driver: null, fill: null, slices: null, children: [] }, patch),
    size: size.mode === "hug"
      ? { ...filled({ target: patch.driver ?? null, aspect: null }, size), pad: filled(NO_PAD, size.pad) }
      : size,
    export: isPlain(output) ? { ...output, scale: filled({ mode: "native" }, output.scale) } : output,
  };
}

const layerCommon = (patch) => ({
  ...patch, name: patch.name ?? null, visible: patch.visible ?? true, locked: patch.locked ?? false,
  opacity: patch.opacity ?? 100, blend: patch.blend ?? "normal",
});

// A layer attached to a photo has an anchor on it, and may be hidden behind its
// subject.
const attachable = (patch) => (patch.anchor === undefined ? null : { occlusion: patch.occlusion ?? null });

export function createImageLayer(patch = {}, { attached = patch.anchor !== undefined } = {}) {
  return {
    ...layerCommon(patch),
    type: "image",
    rotation: patch.rotation ?? 0,
    sourceVersions: patch.sourceVersions ?? [],
    geometry: createGeometry(patch.geometry),
    fit: patch.fit ?? "crop",
    process: patch.process ?? PROCESS_VERSION,
    adjustments: mapItems(patch.adjustments, (item) => filled({ enabled: true, mask: null, strength: 1 }, item)),
    masks: mapItems(patch.masks, (mask) => (mask.kind === "depth" ? filled({ feather: DEFAULT_FEATHER, model: null }, mask) : mask)),
    style: patch.style ?? null,
    ...attachable(patch),
    // Only a photo has layers of its own; an attached picture does not.
    ...(attached ? null : { children: patch.children ?? [] }),
  };
}

function createGeometry(patch) {
  const geometry = filled(DEFAULT_GEOMETRY, patch);
  return isPlain(geometry)
    ? { ...geometry, orient: filled(DEFAULT_GEOMETRY.orient, geometry.orient), crop: filled(DEFAULT_GEOMETRY.crop, geometry.crop) }
    : geometry;
}

// A list's items that are objects, each through `fill`.
function mapItems(items, fill) {
  return Array.isArray(items) ? items.map((item) => (isPlain(item) ? fill(item) : item)) : items ?? [];
}

export function createTextLayer(patch = {}) {
  return {
    ...layerCommon(patch),
    type: "text",
    rotation: patch.rotation ?? 0,
    text: patch.text ?? "",
    bind: patch.bind ?? null,
    autoColor: patch.autoColor ?? false,
    ...attachable(patch),
  };
}

// A wash covers what it is in: the photo it is attached to, or the artboard. Any other shape
// is attached or placed as a text is, and may be hidden behind the subject.
export function createShapeLayer(patch = {}) {
  const node = { ...layerCommon(patch), type: "shape", shape: patch.shape ?? WASH, rotation: patch.rotation ?? 0 };
  return isShape(node) ? { ...node, ...attachable(patch) } : node;
}

export function createGroup(patch = {}) {
  return { ...layerCommon(patch), type: "group", kind: patch.kind ?? "group", children: patch.children ?? [] };
}

// A frame's instance may have `detached`, the keys of its elements the user made nodes of
// their own (frameCommands.detachElement): only where it is given, so one without is as it
// always was.
export function createInstance(patch = {}) {
  return {
    ...layerCommon(patch),
    type: "instance",
    slots: patch.slots ?? {},
    params: patch.params ?? {},
    overrides: patch.overrides ?? {},
    hidden: patch.hidden ?? [],
  };
}

// ── The tree ─────────────────────────────────────────────────────────────────

/** Every node, parents before children, in drawing order: visit(node, { parent,
 *  path, depth }), the parent an artboard, a group or the photo it is attached
 *  to. Those nested deeper than MAX_DEPTH are left out (`too-deep`). */
export function walkNodes(doc, visit) {
  const walk = (parent, path, depth) => {
    list(parent.children).forEach((node, i) => {
      if (!isPlain(node)) return;
      const at = `${path}.children[${i}]`;
      visit(node, { parent, path: at, depth });
      if (depth < MAX_DEPTH) walk(node, at, depth + 1);
    });
  };
  list(doc?.artboards).forEach((board, i) => { if (isPlain(board)) walk(board, `artboards[${i}]`, 1); });
}

// The photo a node is attached to, itself or by the groups it is in; null on the artboard.
// `photos`: what each group there is attached to, kept from one node of a walk to the next
// (it has a parent before what is in it).
function photoAround(node, parent, photos) {
  const photo = parent.type === "image" ? parent : photos.get(parent) ?? null;
  if (photo && node.type === "group") photos.set(node, photo);
  return photo;
}

const isTooDeep = (node, depth) => depth >= MAX_DEPTH && list(node.children).length > 0;

/** { node, parent, path } of the node with this id, or null. */
export function findNode(doc, id) {
  let found = null;
  walkNodes(doc, (node, { parent, path }) => {
    if (!found && node.id === id) found = { node, parent, path };
  });
  return found;
}

// ── Reading ──────────────────────────────────────────────────────────────────

/**
 * A document as read: what it leaves out filled in, everything else (fields,
 * kinds and nodes this app does not know) kept as it is.
 * @param {object} raw
 * @param {{ capabilities?: object }} [options]  this build's flags (capabilities.mjs)
 * @returns {{ doc: object, readOnly: null | { reason: string, at: string } }}
 *   readOnly: the first thing in it this app would lose or draw wrongly, and
 *   where. Such a document is shown and never written back.
 */
export function normalizeDoc(raw, { capabilities = null } = {}) {
  if (!isPlain(raw)) throw new TypeError("Not an edit document");
  if (isNewer(raw.version, DOC_VERSION)) return { doc: raw, readOnly: { reason: "newer-version", at: "version" } };
  const doc = createDoc(raw);
  doc.artboards = mapItems(doc.artboards, fillArtboard);
  return { doc, readOnly: firstOf(unsupportedIn(doc, capabilities)) };
}

/** A stored document, brought to this version. There is only one so far (what
 *  the editor had before it was never stored), so this is the check that it is
 *  one, and normalizeDoc. */
export function migrateDoc(raw, options) {
  if (!isPlain(raw) || raw.schema !== DOC_SCHEMA) throw new TypeError("Not an edit document");
  if (!Number.isInteger(raw.version) || raw.version < DOC_VERSION) {
    throw new RangeError(`No such version of an edit document: ${JSON.stringify(raw.version)}`);
  }
  return normalizeDoc(raw, options);
}

function firstOf(iterator) {
  const { value, done } = iterator.next();
  return done ? null : value;
}

function fillArtboard(board) {
  return createArtboard({ ...board, fill: solidOf(board.fill), children: mapItems(board.children, (node) => fillNode(node, false, 1)) });
}

// A flat colour as the built-in templates and the agent's frame options write one,
// { type: "solid", color }, is a solid fill: a document says what a fill is by its
// `kind` (N18).
function solidOf(fill) {
  if (!isPlain(fill) || fill.kind != null || fill.type !== "solid") return fill;
  const { type: _type, ...rest } = fill;
  return { ...rest, kind: "solid" };
}

// `attached`: on a photo, in a group there too, where a picture has no layers of its own.
function fillNode(raw, attached, depth) {
  const inPhoto = raw.type === "image" || (raw.type === "group" && attached);
  const node = Array.isArray(raw.children) && depth < MAX_DEPTH
    ? { ...raw, children: mapItems(raw.children, (child) => fillNode(child, inPhoto, depth + 1)) }
    : raw;
  switch (node.type) {
    case "image": return createImageLayer(node, { attached });
    case "text": return createTextLayer(node);
    case "shape": return createShapeLayer(node);
    case "group": return createGroup(node);
    case "instance": return createInstance(node);
    default: return node;
  }
}

// Whether a build of these flags lacks what a kind needs.
const lacksIn = (capabilities) => (kind) => !!kind.capability && capabilities?.[kind.capability] === false;

// Whether a build of these flags can't draw an adjustment on a RAW, though it can on another
// picture. One that is turned off is not drawn.
const isBarredFromRaw = ({ kind, enabled }, capabilities) => enabled !== false && capabilities?.[own(ADJUSTMENT_KINDS, kind)?.onRaw] === false;

// Which picture of its file a photo is drawn from, which a saved edit says (editRecipe.mjs
// RENDITIONS): "raw-…" of a RAW.
function renditionOfSource({ source }, sources) {
  const rendition = source?.kind === "source" ? own(sources, source.sid)?.rendition : null;
  return typeof rendition === "string" ? rendition : "";
}

// What this app cannot draw or edit, as { reason, at }: kinds it does not know
// or has not made, newer versions of ones it has, and (given `capabilities`)
// what this build of it lacks.
function* unsupportedIn(doc, capabilities = null) {
  const lacks = lacksIn(capabilities);

  for (const [id, component] of Object.entries(isPlain(doc.components) ? doc.components : {})) {
    const at = `components["${id}"]`;
    if (!COMPONENT_FORMATS.includes(component?.format)) yield { reason: "unknown-format", at: `${at}.format` };
    else for (const [path, bind] of templateBindings(component)) if (hasUnknownToken(bind)) yield { reason: "unknown-token", at: `${at}.${path}` };
  }
  if (doc.encode != null && !(isPlain(doc.encode) && ENCODE_FORMATS.includes(doc.encode.format ?? null))) {
    yield { reason: "unsupported", at: "encode.format" };
  }

  const boards = list(doc.artboards);
  if (boards.length > 1) yield { reason: "unsupported", at: "artboards" };
  for (const [i, board] of boards.entries()) {
    const at = `artboards[${i}]`;
    if (!SIZE_MODES.includes(board?.size?.mode)) yield { reason: "unsupported", at: `${at}.size.mode` };
    const fill = board?.fill;
    if (fill != null && !FILL_KINDS.includes(fill.kind)) yield { reason: "unsupported", at: `${at}.fill.kind` };
    if (fill?.kind === "derived" && !DERIVED_MODES.includes(fill.mode)) yield { reason: "unsupported", at: `${at}.fill.mode` };
    if (board?.slices != null && !SLICE_KINDS.includes(board.slices.kind)) yield { reason: "unsupported", at: `${at}.slices.kind` };
    if (board?.export != null && !SCALE_MODES.includes(board.export.scale?.mode)) yield { reason: "unsupported", at: `${at}.export.scale.mode` };
  }

  const nodes = [];
  const photos = new Map();
  walkNodes(doc, (node, { parent, path, depth }) => nodes.push({ node, photo: photoAround(node, parent, photos), path, depth }));
  for (const { node, photo, path, depth } of nodes) {
    if (isTooDeep(node, depth)) yield { reason: "too-deep", at: path };
    if (node.type === ADJUSTMENT_LAYER) yield { reason: "adjustment-layer", at: path };
    else if (!NODE_TYPES.includes(node.type)) yield { reason: "unknown-node", at: path };
    if (node.blend !== undefined && node.blend !== "normal") yield { reason: "unsupported", at: `${path}.blend` };
    if (node.place?.of !== undefined && node.place.of !== "parent") yield { reason: "unsupported", at: `${path}.place.of` };
    if (node.type === "group" && !GROUP_KINDS.includes(node.kind)) yield { reason: "unknown-group", at: path };
    if (node.type === "shape" && !SHAPE_KINDS.includes(node.shape)) yield { reason: "unknown-node", at: `${path}.shape` };
    if (node.type === "text" && hasUnknownToken(node.bind)) yield { reason: "unknown-token", at: `${path}.bind` };
    for (const [key, override] of Object.entries(node.type === "instance" && isPlain(node.overrides) ? node.overrides : {})) {
      if (hasUnknownToken(override?.bind)) yield { reason: "unknown-token", at: `${path}.overrides["${key}"].bind` };
      if (override?.source != null && !SOURCE_KINDS.includes(override.source.kind)) yield { reason: "unknown-source", at: `${path}.overrides["${key}"].source` };
    }
    if (node.type === "image") yield* unsupportedInImage(node, path, capabilities, isPlain(doc.sources) ? doc.sources : {});
    // Only a mask something refers to has to be worked out.
    if (photo) yield* missingMask(node.occlusion, photo.masks, `${path}.occlusion`, lacks);
  }
}

// Whether one of a photo's versions is another of the document's sources. (One of a sticker's
// is a file, or pixels.)
const isMadePicture = (layer, version) => layer.source?.kind === "source" && version?.source?.kind === "source";

function* unsupportedInImage(layer, path, capabilities, sources) {
  const lacks = lacksIn(capabilities);
  const rendition = renditionOfSource(layer, sources);
  if (!SOURCE_KINDS.includes(layer.source?.kind)) yield { reason: "unknown-source", at: `${path}.source` };
  for (const [i, version] of list(layer.sourceVersions).entries()) {
    const at = `${path}.sourceVersions[${i}]`;
    if (!SOURCE_KINDS.includes(version?.source?.kind)) yield { reason: "unknown-source", at };
    else if (isMadePicture(layer, version) && typeof version.via === "string" && !SOURCE_VIAS.includes(version.via)) yield { reason: "unknown-source", at: `${at}.via` };
  }
  if (!FITS.includes(layer.fit)) yield { reason: "unsupported", at: `${path}.fit` };
  if (layer.matte != null && !MATTE_KINDS.includes(layer.matte.kind)) yield { reason: "unsupported", at: `${path}.matte.kind` };
  if (isNewer(layer.process, EDITED_PICTURE_PROCESS)) yield { reason: "newer-process", at: `${path}.process` };
  if (layer.geometry?.warp != null) yield { reason: "warp", at: `${path}.geometry.warp` };
  for (const [i, adjustment] of list(layer.adjustments).entries()) {
    const at = `${path}.adjustments[${i}]`;
    const reason = adjustmentProblem(adjustment, capabilities)
      ?? (rendition.startsWith("raw-") && isBarredFromRaw(adjustment, capabilities) ? "no-executor" : null);
    if (reason) yield { reason, at };
    yield* missingMask(adjustment?.mask, layer.masks, `${at}.mask`, lacks);
  }
  // A RAW's render for a LUT, which the edit can be on with none on it: on another picture of the
  // RAW, of another shape, its crop would be another.
  if (rendition === "raw-neutral" && capabilities?.lutRaw === false) yield { reason: "no-executor", at: `${path}.source` };
  for (const [i, mask] of list(layer.masks).entries()) {
    const at = `${path}.masks[${i}]`;
    const kind = own(MASK_KINDS, mask?.kind);
    if (!kind) yield { reason: "unknown-mask", at };
    else if (!kind.implemented) yield { reason: "unimplemented-mask", at };
    else if (isNewer(mask.v, kind.v)) yield { reason: "newer-mask", at };
  }
}

/**
 * Why an adjustment cannot be drawn, or null where it can: a kind this app does not
 * know or has not made, a newer version of one, or one this build has no executor
 * for. Read-only opening (normalizeDoc) and the choice of a render executor
 * (render/executors) both go by it, so the two never disagree.
 * @param {object} adjustment
 * @param {object|null} capabilities  this build's flags (capabilities.mjs)
 */
export function adjustmentProblem(adjustment, capabilities = null) {
  const kind = own(ADJUSTMENT_KINDS, adjustment?.kind);
  if (!kind) return "unknown-adjustment";
  if (!kind.implemented) return "unimplemented-adjustment";
  if (isNewer(adjustment.v, kind.v)) return "newer-adjustment";
  if (lacksIn(capabilities)(kind)) return "no-executor";
  return null;
}

function* missingMask(ref, masks, at, lacks) {
  const mask = ref && list(masks).find((item) => item?.id === ref.mask);
  const kind = mask && own(MASK_KINDS, mask.kind);
  if (kind && lacks(kind)) yield { reason: "mask-unavailable", at };
}

// What the texts of a template are bound to, as [path, bind]: frameUserTemplates'
// tokenSourceOf, of the template as its document keeps it.
function* templateBindings({ format, def }) {
  if (format === BUILTIN_FRAME_FORMAT) {
    for (const [i, element] of list(def?.elements).entries()) {
      const at = `def.elements[${i}]`;
      if (element?.type === "exif") yield [`${at}.fields`, { exif: { fields: element.fields } }];
      else if (element?.type === "text" && element.content != null) yield [`${at}.content`, { content: element.content }];
    }
  } else if (format === USER_FRAME_FORMAT) {
    for (const [i, layer] of list(def?.layers).entries()) yield [`def.layers[${i}].tokenSource`, layer?.tokenSource];
  }
}

function hasUnknownToken(bind) {
  if (bind == null) return false;
  if (bind.exif != null && !isPlain(bind.exif)) return true;
  if (bind.exif) {
    const fields = bind.exif.fields ?? [];
    return !Array.isArray(fields) || fields.some((field) => !BIND_EXIF_FIELDS.includes(field));
  }
  if (typeof bind.content !== "string") return true;
  return [...bind.content.matchAll(/\{(\w+)\}/g)].some(([, token]) => !BIND_TOKENS.includes(token));
}

// ── Checking ─────────────────────────────────────────────────────────────────

const REGION_SLACK = 1e-9;

// As big as anything the layout reads may be, and as small as what it divides by:
// past that its own numbers would be infinite, or nothing.
const MOST = 1e9;
export const LEAST = 1e-9;

// NaN is let through, for checkFinite to refuse.
const inRange = (value, least = -MOST) => typeof value === "number" && !(value < least || value > MOST);
const isNumber = (value) => inRange(value) && !Number.isNaN(value);
const isPositive = (value) => isNumber(value) && value >= LEAST;
const isPair = (value) => isPlain(value) && isPositive(value.w) && isPositive(value.h);
// { w, h } or "W:H".
const isRatio = (value) => isPair(typeof value === "string" ? aspectSides(value) : value);

/**
 * What is wrong with a document, as { path, code } (section 3.10); empty when it
 * is sound. Takes any JSON value, an agent's included, and never throws.
 * @param {object} options
 *   forWrite: also refuse what this app does not draw, the registered kinds
 *     included (the codes are normalizeDoc's reasons), and numbers JSON has no
 *     word for.
 */
export function validateDoc(doc, { forWrite = false } = {}) {
  const problems = [];
  const add = (path, code) => problems.push({ path, code });
  if (!isPlain(doc)) return [{ path: "", code: "not-a-document" }];

  if (doc.schema !== DOC_SCHEMA) add("schema", "schema");
  if (doc.version !== DOC_VERSION) add("version", "version");
  checkObjects(doc, ["sources", "components", "encode"], "", add);
  for (const [sid, source] of Object.entries(isPlain(doc.sources) ? doc.sources : {})) {
    if (!isSoundId(sid)) add(`sources["${sid}"]`, "source-id");
    if (!isPositive(source?.s1Aspect)) add(`sources["${sid}"].s1Aspect`, "s1-aspect");
  }
  checkMembers(doc.components, "components", add);
  for (const [cid, component] of Object.entries(isPlain(doc.components) ? doc.components : {})) checkTemplate(component, `components["${cid}"].def`, add);
  if (list(doc.artboards).length !== 1) add("artboards", "artboard-count");

  checkIds(doc, add);
  list(doc.artboards).forEach((board, i) => {
    if (isPlain(board)) checkArtboard(board, `artboards[${i}]`, { doc, add });
    else add(`artboards[${i}]`, "bad-node");
  });
  if (forWrite) {
    for (const { reason, at } of unsupportedIn(doc)) if (reason !== "too-deep") add(at, reason);
    checkFinite(doc, add);
  }
  return problems;
}

// Of their own, and of none of the nodes a template instance resolves to, which
// are called by the instance and their element ("frame/model").
function checkIds(doc, add) {
  const instances = [];
  walkNodes(doc, (node) => { if (node.type === "instance" && isSoundId(node.id)) instances.push(`${node.id}/`); });
  const ids = new Set();
  walkNodes(doc, (node, { path, depth }) => {
    if (isTooDeep(node, depth)) add(path, "too-deep");
    if (!isSoundId(node.id)) add(path, "node-id");
    else if (ids.has(node.id) || instances.some((prefix) => node.id.startsWith(prefix))) add(path, "duplicate-id");
    else ids.add(node.id);
  });
}

// What is left out is for normalizeDoc to fill in; what is there and is of
// another type would be taken for empty, or lost.
function checkObjects(holder, keys, path, add) {
  for (const key of keys) if (holder[key] !== undefined && !isPlain(holder[key])) add(`${path}${key}`, "not-an-object");
}

function checkLists(holder, keys, path, add) {
  for (const key of keys) if (holder[key] !== undefined && !Array.isArray(holder[key])) add(`${path}${key}`, "not-a-list");
}

// The members of a table of objects.
function checkMembers(table, path, add) {
  for (const [key, member] of Object.entries(isPlain(table) ? table : {})) {
    if (member != null && !isPlain(member)) add(`${path}["${key}"]`, "not-an-object");
  }
}

// Nothing fills a template in, so it has to be there. What one of a format this
// app does not know is made of is not its to judge.
function checkTemplate(component, path, add) {
  const { format, def } = component ?? {};
  const parts = own(TEMPLATE_PARTS, format);
  if (!parts) return;
  if (!isPlain(def)) {
    add(path, "not-an-object");
    return;
  }
  if (def[parts] != null) checkLists(def, [parts], `${path}.`, add);
  const keys = new Set(def.canvas?.scrim ? ["scrim"] : []); // resolveInstance's name for the wash
  list(def[parts]).forEach((part, i) => {
    const at = `${path}.${parts}[${i}]`;
    if (!isPlain(part)) add(at, "not-an-object");
    else if (format === BUILTIN_FRAME_FORMAT) checkElement(part, at, { keys, add });
    else if (format === USER_FRAME_FORMAT) checkSavedLayer(part, at, add);
  });
  if (format === BUILTIN_FRAME_FORMAT) checkStops(def.canvas?.scrim, `${path}.canvas.scrim`, add);
  checkPhotoStyle(def.canvas?.photo, `${path}.canvas.photo`, add);
}

// What an element makes is called by its key, which is of its own in the template.
function checkElement(element, path, { keys, add }) {
  const { key, anchor, soloAnchor, style } = element;
  if (typeof key !== "string" || !key || keys.has(key)) add(`${path}.key`, "element-key");
  keys.add(key);
  for (const [field, at] of [["anchor", anchor], ["soloAnchor", soloAnchor]]) {
    // A `v` is an edge's name, or how far down.
    checkNumbers(at, ["inset", "dx", "dy", ...(typeof own(at, "v") === "number" ? ["v"] : [])], `${path}.${field}`, add);
  }
  checkNumbers(style, ["size", "rotation", "tracking"], `${path}.style`, add);
  checkStrings(element, ["content", "sep", "color"], path, add);
  checkStrings(style, ["font"], `${path}.style`, add);
  checkWeight(style, "weight", `${path}.style`, add);
}

function checkSavedLayer(layer, path, add) {
  checkMeasures(layer, path, add);
  checkNumbers(layer, ["heightS", "naturalWidth", "naturalHeight"], path, add);
  checkStrings(layer, ["stickerPath"], path, add);
  checkStrings(layer.logoRef, ["id", "color"], `${path}.logoRef`, add);
  checkBind(layer.tokenSource, `${path}.tokenSource`, add);
  checkNumbers(layer.sizeS, ALL_SIZES, `${path}.sizeS`, add);
  if (layer.type === "shape") checkShape(layer, path, add);
  if (layer.type === "sticker") {
    if (layer.geometry != null && !isSoundGeometry(layer.geometry)) add(`${path}.geometry`, "geometry");
    checkPhotoStyle(layer.style, `${path}.style`, add);
  }
  if (layer.pin != null) for (const axis of AXES) if (layer.pin[axis] != null && !isSoundPin(layer.pin[axis], axis)) add(`${path}.pin.${axis}`, "place");
  if (layer.type === "overlay") checkStops(layer, path, add);
}

// The colours of a template's wash, which are looked into to make its layer.
function checkStops(wash, path, add) {
  list(wash?.gradient?.stops).forEach((stop, i) => { if (!isPlain(stop)) add(`${path}.gradient.stops[${i}]`, "not-an-object"); });
}

// A number, where there is one.
function checkNumbers(holder, fields, path, add, { least, most = Infinity } = {}) {
  for (const field of fields) {
    const value = own(holder, field);
    if (value != null && (!inRange(value, least) || value > most)) add(`${path}.${field}`, "bad-number");
  }
}

// A text, where there is one. What is put into words, or looked up by, has to be
// one: of another type it may be no word at all ({ toString: 1 }).
function checkStrings(holder, fields, path, add) {
  for (const field of fields) {
    const value = own(holder, field);
    if (value != null && typeof value !== "string") add(`${path}.${field}`, "not-a-string");
  }
}

// A yes or a no, where there is one: of another type it would be taken for one ("no" is
// a yes).
function checkBooleans(holder, fields, path, add) {
  for (const field of fields) {
    const value = own(holder, field);
    if (value != null && typeof value !== "boolean") add(`${path}.${field}`, "not-a-boolean");
  }
}

// A number, or a word CSS has for one.
function checkWeight(holder, field, path, add) {
  if (isObject(own(holder, field))) add(`${path}.${field}`, "font-weight");
}

// Every size a layer can have, once.
const ALL_SIZES = /* @__PURE__ */ Object.freeze([...new Set([...LAYER_SIZE_FIELDS.text, ...LAYER_SIZE_FIELDS.shape])]);

// What only a shape has. A template's (checkSavedLayer) says its size in `sizeS`.
function checkShape(node, path, add) {
  if (!isShape(node)) return;
  checkNumbers(node, ["cornerRadius", "strokeWidth"], path, add, { least: 0 });
  const [least, most] = SHAPE_CORNERS;
  for (const field of ["sides", "points"]) {
    const value = own(node, field);
    if (value != null && !(Number.isInteger(value) && value >= least && value <= most)) add(`${path}.${field}`, "shape-corners");
  }
  checkNumbers(node, ["inner"], path, add, { least: 0, most: 1 });
}

// What a layer's box is worked out from, and its sizes. A picture may be of no size.
function checkMeasures(layer, path, add, { turned = true } = {}) {
  checkNumbers(layer, [...(turned ? ["rotation"] : []), "tracking", "lineHeight", ...LAYER_SIZE_FIELDS.text], path, add);
  checkNumbers(layer, ["width", "height", "scale"], path, add, { least: 0 });
  checkNumbers(layer, ["glowIntensity"], path, add, { least: 0, most: MAX_GLOWS });
  checkStrings(layer, ["text", "fontFamily"], path, add);
  checkWeight(layer, "fontWeight", path, add);
}

// Where words come from. What this app has no words for is for hasUnknownToken.
function checkBind(bind, path, add) {
  checkStrings(bind, ["content", "from", "resolved"], path, add);
  checkStrings(own(bind, "exif"), ["sep"], `${path}.exif`, add);
}

// Which logo a picture is, and in what colour. A source of another kind is not
// looked into.
function checkLogo({ source, tint }, path, add) {
  checkStrings(tint, ["color"], `${path}.tint`, add);
  if (source?.kind !== "brand-logo" && source?.kind !== "personal-logo") return;
  checkStrings(source, ["bind", "key"], `${path}.source`, add);
  checkStrings(source.logoRef, ["id"], `${path}.source.logoRef`, add);
}

// A photo's corners, shadow and inner border, on its layer or in the template that gives
// them. A width under nothing is no width, and a side is one of the four, once.
function checkPhotoStyle(style, path, add) {
  if (style == null) return;
  if (!isPlain(style)) {
    add(path, "not-an-object");
    return;
  }
  checkNumbers(style, ["radius", "shadow"], path, add);
  checkNumbers(style, ["innerBorderWidth"], path, add, { least: 0 });
  checkStrings(style, ["innerBorderColor"], path, add);
  const { innerBorderWidths: widths, innerBorderSides: sides } = style;
  if (isPlain(widths)) checkNumbers(widths, PHOTO_SIDES, `${path}.innerBorderWidths`, add, { least: 0 });
  else if (widths != null) add(`${path}.innerBorderWidths`, "not-an-object");
  if (sides == null) return;
  if (!Array.isArray(sides)) add(`${path}.innerBorderSides`, "not-a-list");
  else sides.forEach((side, i) => { if (!PHOTO_SIDES.includes(side) || sides.indexOf(side) !== i) add(`${path}.innerBorderSides[${i}]`, "side"); });
}

// NaN and the infinities are written as null, so what is read again would be
// another document.
function checkFinite(doc, add) {
  const queue = [{ value: doc, path: "" }];
  while (queue.length) {
    const { value, path } = queue.pop();
    if (typeof value === "number" && !Number.isFinite(value)) add(path, "not-finite");
    if (Array.isArray(value)) value.forEach((item, i) => queue.push({ value: item, path: `${path}[${i}]` }));
    else if (isObject(value)) for (const [key, member] of Object.entries(value)) queue.push({ value: member, path: path ? `${path}.${key}` : key });
  }
}

function checkArtboard(board, path, { doc, add }) {
  const children = list(board.children).filter(isPlain);
  const images = new Map(children.filter((node) => node.type === "image").map((node) => [node.id, node]));
  const driver = images.get(board.driver) || null;
  const size = isPlain(board.size) ? board.size : {};

  const instances = [];
  walkNodes({ artboards: [board] }, (node) => { if (node.type === "instance") instances.push(node); });
  const slotted = slotTargets(instances);

  if (board.driver != null && !driver) add(`${path}.driver`, "driver");
  // Under all else: the photo is fixed at the bottom of the artboard (docs/edit-document.md
  // 8.2 and the end of 13.3), also now that a node can change its parent.
  if (driver && list(board.children)[0] !== driver) add(`${path}.children`, "driver-order");
  if (size.mode === "hug") {
    if (board.driver == null) add(`${path}.driver`, "driver");
    if (driver && driver.fit !== "crop") add(`${path}.driver`, "driver-fit");
    if (driver && (driver.rotation ?? 0) !== 0) add(`${path}.driver`, "driver-rotation");
    const target = instances.find((node) => node.id === size.target);
    if (driver && size.target !== board.driver && !(target && slotTargets([target]).has(board.driver))) add(`${path}.size.target`, "hug-target");
    if (!isSoundPad(size.pad)) add(`${path}.size.pad`, "pad");
    if (size.aspect != null && !isRatio(size.aspect)) add(`${path}.size.aspect`, "size-aspect");
  } else if (size.mode === "fixed") {
    if (!isPair(size.aspect)) add(`${path}.size.aspect`, "size-aspect");
    checkFixed(board, path, { doc, add });
  } else if (size.mode == null) {
    add(`${path}.size`, "size");
  }
  checkObjects(board, ["export"], `${path}.`, add);
  checkScale(board.export?.scale, `${path}.export.scale`, add);
  checkSlices(board.slices, `${path}.slices`, add);

  const context = { doc, add, images, slotted, driver, taken: new Set(), photos: new Map() };
  checkChildren(board, path, context);
  walkNodes({ artboards: [board] }, (node, { parent, path: at }) => {
    checkNode(node, parent, at.replace("artboards[0]", path), context);
  });
}

// Margins may be negative, but leave something of the photo's short edge (1 R).
function isSoundPad(pad) {
  const { top, right, bottom, left } = isPlain(pad) ? pad : {};
  return [top, right, bottom, left].every(isNumber) && 1 + top + bottom >= LEAST && 1 + left + right >= LEAST;
}

// What each mode is in.
const SCALE_FIELDS = { width: "px", "long-edge": "px", factor: "k" };

function checkScale(scale, path, add) {
  const field = own(SCALE_FIELDS, own(scale, "mode"));
  if (field && !inRange(scale[field], LEAST)) add(`${path}.${field}`, "export-scale");
}

/** The photos these instances' slots hold, by id. */
export function slotTargets(instances) {
  return new Set(instances.flatMap((node) => [...slotsOf(node)].map(([, id]) => id)));
}

// An instance's slots as [path, image id].
function* slotsOf(instance) {
  const slots = isPlain(instance.slots) ? instance.slots : {};
  if (slots.photo != null) yield ["slots.photo", slots.photo];
  for (const [key, id] of Object.entries(isPlain(slots.cells) ? slots.cells : {})) yield [`slots.cells["${key}"]`, id];
}

// A collage: one instance of a layout and the photos in its cells (its slot for a
// single photo shows none), which only the crop tells apart (the ratio it is held
// to is the cell's).
function checkFixed(board, path, { doc, add }) {
  const children = list(board.children);
  const collage = children.find((node) => node?.type === "instance" && own(doc.components, node.component)?.format === COLLAGE_FORMAT);
  if (!collage) add(path, "fixed-children");
  const cells = new Set(isPlain(collage?.slots?.cells) ? Object.values(collage.slots.cells) : []);
  children.forEach((node, i) => {
    if (node === collage) return;
    const at = `${path}.children[${i}]`;
    if (node?.type !== "image" || !cells.has(node.id)) {
      add(at, "fixed-children");
      return;
    }
    const { orient, angle, overflow, warp } = isPlain(node.geometry) ? node.geometry : {};
    const turned = !!orient?.q || !!orient?.flop || !!angle || !!overflow || warp != null;
    if (turned || [node.adjustments, node.masks, node.children].some((items) => list(items).length)) add(at, "fixed-locked");
  });
}

/** Whether a slice may be of this ratio of its own, { w, h }. */
export function isSliceRatio(custom) {
  const isSide = (side) => isNumber(side) && side >= SLICE_SIDES[0] && side <= SLICE_SIDES[1];
  return isPlain(custom) && isSide(custom.w) && isSide(custom.h);
}

// Slices of the artboard (3.3). A default region is worked out from the artboard
// when it is read, so there is none: one that is there is a mistake, said once. What the
// split tool kept before R3 (a region of the turned photo, the preview it was made on) is
// no part of a document.
function checkSlices(slices, path, add) {
  if (!isPlain(slices)) return;
  if (slices.legacy !== undefined || slices.basis !== undefined) add(path, "slices-legacy");
  const { aspectKey, custom, count, region } = slices;
  if (aspectKey !== CUSTOM_SLICE_ASPECT && !SLICE_ASPECT_KEYS.includes(aspectKey)) add(`${path}.aspectKey`, "slices-aspect");
  if (custom != null && !isSliceRatio(custom)) add(`${path}.custom`, "slices-aspect");
  if (count != null && !(Number.isInteger(count) && count >= SLICE_COUNTS[0] && count <= SLICE_COUNTS[1])) add(`${path}.count`, "slices-count");
  if (slices.auto && region != null) {
    add(`${path}.region`, "slices-region");
    return;
  }
  if (region == null) {
    if (!slices.auto) add(`${path}.region`, "slices-region");
    return;
  }
  const inside = (start, length) => isNumber(start) && isPositive(length) && start >= -REGION_SLACK && start + length <= 1 + REGION_SLACK;
  if (!inside(region.x, region.w) || !inside(region.y, region.h)) add(`${path}.region`, "slices-region");
}

function checkChildren(container, path, { add }) {
  checkLists(container, ["children"], `${path}.`, add);
  list(container.children).forEach((node, i) => { if (!isPlain(node)) add(`${path}.children[${i}]`, "bad-node"); });
}

function checkNode(node, parent, path, context) {
  const { add } = context;
  checkChildren(node, path, context);
  checkStrings(node, ["name"], path, add);
  checkBooleans(node, ["visible", "locked"], path, add);
  if (node.blend !== "normal") add(`${path}.blend`, "blend");
  // The photo to hug has a rule of its own for how it is turned.
  if (["image", "text", "shape"].includes(node.type)) checkMeasures(node, path, add, { turned: node !== context.driver });
  if (node.type === "text") checkBind(node.bind, `${path}.bind`, add);
  if (node.type === "shape") checkShape(node, path, add);
  if (node.type === "image") checkImage(node, path, context);
  if (node.type === "instance") checkInstance(node, path, context);
  if (node.type === "group" && node.kind === "group") checkNumbers(node, ["opacity"], path, add, { least: 0, most: 100 });
  const photo = photoAround(node, parent, context.photos);
  if (photo) checkAttached(node, photo, path, context);
  else checkPlaced(node, parent, path, context);
}

function checkImage(layer, path, { doc, add }) {
  if (layer.source?.kind === "source" && !own(doc.sources, layer.source.sid)) add(`${path}.source`, "source");
  checkLogo(layer, path, add);
  checkNumbers(layer.natural, ["w", "h"], `${path}.natural`, add);
  checkPhotoStyle(layer.style, `${path}.style`, add);
  checkLists(layer, ["adjustments", "masks", "sourceVersions"], `${path}.`, add);
  checkSourceVersions(layer, path, doc, add);
  checkItems(layer.adjustments, `${path}.adjustments`, "adjustment", add);
  checkItems(layer.masks, `${path}.masks`, "mask", add);
  list(layer.adjustments).forEach((item, i) => checkMaskRef(item?.mask, layer.masks, `${path}.adjustments[${i}].mask`, add));
  if (!isSoundGeometry(layer.geometry)) {
    add(`${path}.geometry`, "geometry");
    return;
  }
  // The photo's shape is its source's. A picture whose shape the document does
  // not hold (a sticker) is judged by what is so of every shape.
  const aspect = layer.source?.kind === "source" ? own(doc.sources, layer.source.sid)?.s1Aspect : null;
  const fits = isPositive(aspect)
    ? cropFits(layer.geometry, d4Dims(layer.geometry.orient, aspect, 1))
    : cropFits(leastExtent(layer.geometry), { w: 1, h: 1 });
  if (!layer.geometry.overflow && !fits) add(`${path}.geometry.crop`, "crop-fits");
}

// The pictures made of the photo that it can be drawn from, each once: the photo itself is
// none of them. A `via` nobody knows is a later version's (unsupportedInImage).
function checkSourceVersions(layer, path, doc, add) {
  const listed = new Set([SOURCE_ID]);
  list(layer.sourceVersions).forEach((version, i) => {
    if (!isMadePicture(layer, version)) return;
    const at = `${path}.sourceVersions[${i}]`;
    const { sid } = version.source;
    if (!own(doc.sources, sid)) add(`${at}.source`, "source");
    else if (listed.has(sid)) add(`${at}.source`, "source-version");
    listed.add(sid);
    if (typeof version.via !== "string") add(`${at}.via`, "via");
  });
}

// The least of the photo a crop takes up, whatever the photo's shape: turned, its
// width still goes w·cos across it and its height h·cos down it. What each adds
// to the other depends on the shape, and is left out.
const leastExtent = (geometry) => ({ ...geometry, angle: 0, crop: cropExtent(geometry.crop, geometry.angle, { across: 0 }) });

function isSoundGeometry(geometry) {
  const { orient, angle, crop, overflow } = isPlain(geometry) ? geometry : {};
  return [0, 1, 2, 3].includes(orient?.q) && typeof orient.flop === "boolean" && isNumber(angle) && typeof overflow === "boolean"
    && isNumber(crop?.cx) && isNumber(crop.cy) && isPositive(crop.w) && isPositive(crop.h);
}

// A layer's adjustments, or its masks: ids of their own, and a version.
function checkItems(items, path, what, add) {
  const ids = new Set();
  list(items).forEach((item, i) => {
    const at = `${path}[${i}]`;
    if (typeof item?.id !== "string" || !item.id || ids.has(item.id)) add(at, `${what}-id`);
    ids.add(item?.id);
    if (!Number.isInteger(item?.v) || item.v < 1) add(at, `${what}-v`);
  });
}

// A depth mask is cut at a depth (0 is one); no other mask has any.
function checkMaskRef(ref, masks, path, add) {
  if (ref == null) return;
  const mask = list(masks).find((item) => item?.id === ref.mask);
  if (!mask) add(path, "mask-ref");
  else if (mask.kind === "depth" ? !(isNumber(ref.z) && ref.z >= 0 && ref.z <= 1) : ref.z !== undefined) add(path, "mask-z");
}

function checkInstance(node, path, { doc, images, taken, add }) {
  if (!own(doc.components, node.component)) add(`${path}.component`, "component");
  checkObjects(node, ["slots", "params", "overrides"], `${path}.`, add);
  checkLists(node, ["hidden"], `${path}.`, add);
  checkMembers(node.overrides, `${path}.overrides`, add);
  for (const [key, override] of Object.entries(isPlain(node.overrides) ? node.overrides : {})) {
    const at = `${path}.overrides["${key}"]`;
    checkMeasures(override, at, add);
    checkBind(own(override, "bind"), `${at}.bind`, add);
    checkLogo(override ?? {}, at, add);
    if (override?.place != null && !isSoundPart(override.place)) add(`${at}.place`, "place");
  }
  checkNumbers(own(node.params, "mockup"), ["exposure", "radius"], `${path}.params.mockup`, add);
  if (node.detached !== undefined && FRAME_FORMATS.includes(own(doc.components, node.component)?.format)) checkDetached(node, path, add);
  const { cells } = isPlain(node.slots) ? node.slots : {};
  if (cells != null && !isPlain(cells)) add(`${path}.slots.cells`, "not-an-object");
  for (const [slot, id] of slotsOf(node)) {
    const image = images.get(id);
    if (!image) add(`${path}.${slot}`, "slot-target");
    else if (taken.has(id)) add(`${path}.${slot}`, "slot-shared");
    else if (slot !== "slots.photo" && image.fit !== "fill") add(`${path}.${slot}`, "cell-fit");
    taken.add(id);
  }
}

// The keys of the elements made nodes of their own: each once, and none of them deleted,
// which is another thing (restoring brings a deleted one back, never a detached one). A
// key the template does not have is kept, as `hidden` keeps one.
function checkDetached({ detached, hidden }, path, add) {
  const at = `${path}.detached`;
  if (!Array.isArray(detached) || detached.some((key) => typeof key !== "string")) {
    add(at, "detached-key");
    return;
  }
  if (new Set(detached).size !== detached.length) add(at, "detached-duplicate");
  if (Array.isArray(hidden) && detached.some((key) => hidden.includes(key))) add(at, "detached-hidden");
}

function checkAttached(node, photo, path, { add }) {
  // A group has no place of its own, nor a depth: each thing in it has.
  if (node.type === "group" && node.kind === "group") {
    if (node.occlusion != null) add(`${path}.occlusion`, "occlusion");
    return;
  }
  if (!["image", "text", "shape"].includes(node.type)) {
    add(path, "attached-type");
    return;
  }
  if (node.children !== undefined) add(`${path}.children`, "attached-children");
  checkMaskRef(node.occlusion, photo.masks, `${path}.occlusion`, add);
  if (isWash(node)) return;
  // It may be off the photo: what hangs over an edge is still the photo's.
  const { u, v } = isPlain(node.anchor) ? node.anchor : {};
  if (!isNumber(u) || !isNumber(v)) add(`${path}.anchor`, "anchor");
}

const EDGES = { h: ["left", "center", "right"], v: ["top", "center", "bottom"] };
const AXES = ["h", "v"];
const isSoundPin = (pin, axis) => isPlain(pin) && EDGES[axis].includes(pin.edge) && isNumber(pin.d);
const isSoundPlace = (place) => isPlain(place) && place.of === "parent" && AXES.every((axis) => isSoundPin(place[axis], axis));
// What the user changed of where a template has an element: along the other axis, if
// only one is said, it goes on following the template.
const isSoundPart = (place) => isPlain(place) && place.of === "parent" && AXES.some((axis) => place[axis] != null)
  && AXES.every((axis) => place[axis] == null || isSoundPin(place[axis], axis));

function checkPlaced(node, parent, path, { images, slotted, driver, add }) {
  if (node.occlusion != null) add(`${path}.occlusion`, "occlusion");
  // Only photos and groups have layers of their own.
  if (node.children !== undefined && ["text", "shape", "instance"].includes(node.type)) add(`${path}.children`, "children");
  const clip = node.type === "group" && node.kind === "clip";
  if (clip && !(isPositive(node.width) && isPositive(node.height))) add(path, "clip-size");
  // What has no place of its own: the photo the artboard hugs, one an instance
  // shows, a wash (it covers its parent), a group and an instance.
  const positioned = node.type === "text" || clip || isShape(node)
    || (node.type === "image" && node !== driver && !(images.get(node.id) === node && slotted.has(node.id)));
  if (positioned && !isSoundPlace(node.place)) add(`${path}.place`, "place");
}

// ── Comparing ────────────────────────────────────────────────────────────────

/** The same edit? Key order and undefined members make no difference, numbers
 *  are exact. `sources` is left out: a RAW's better rendition replaces the one
 *  it opened with outside the history. So is the custom ratio the slices keep
 *  while a preset is chosen: what the field holds is no edit. */
export function docEquals(a, b) {
  return equal(a, b, (key, x, y) => {
    if (key === "sources") return true;
    return key === "artboards" ? equalItems(x, y, (p, q) => equal(p, q, compareArtboardMember)) : undefined;
  });
}

function compareArtboardMember(key, x, y) {
  return key === "slices" ? slicesEqual(x, y) : undefined;
}

function slicesEqual(x, y) {
  if (!isPlain(x) || !isPlain(y)) return equal(x ?? null, y ?? null);
  const custom = x.aspectKey === CUSTOM_SLICE_ASPECT || y.aspectKey === CUSTOM_SLICE_ASPECT;
  return equal(x, y, (key) => (key === "custom" && !custom ? true : undefined));
}

/** The same JSON value, for a part of a document: what docEquals says of a whole
 *  one, with nothing left out. */
export const valueEquals = (a, b) => equal(a, b);

// `member(key, x, y)` may answer for one member of the outermost object.
function equal(x, y, member = null) {
  if (Object.is(x, y) || x === y) return true;
  if (Array.isArray(x) || Array.isArray(y)) return Array.isArray(x) && Array.isArray(y) && equalItems(x, y, equal);
  if (!isObject(x) || !isObject(y)) return false;
  const same = (key) => member?.(key, x[key], y[key]) ?? equal(x[key], y[key]);
  for (const key of Object.keys(x)) if (!same(key)) return false;
  for (const key of Object.keys(y)) if (!Object.hasOwn(x, key) && !same(key)) return false;
  return true;
}

function equalItems(x, y, same) {
  if (!Array.isArray(x) || !Array.isArray(y)) return equal(x, y);
  return x.length === y.length && x.every((item, i) => same(item, y[i]));
}

/** A node (or an array of nodes) for a cache key: without the ids of nodes,
 *  adjustments and masks, which say nothing about the pixels (nor does which
 *  photo a text is bound to: what it says is there), and with a reference to a
 *  mask as its place among the photo's masks. A reference to a mask that is not
 *  in `value` stays as it is: take the `children` or `adjustments` of the layer's
 *  result, not the result of them alone. */
export function withoutIds(value) {
  return stripIds(value, null);
}

function stripIds(value, masks) {
  if (Array.isArray(value)) return value.map((item) => stripIds(item, masks));
  if (!isPlain(value)) return value;
  const { id: _id, ...node } = value;
  const indexed = (ref, among) => {
    const index = ref ? list(among).findIndex((mask) => mask?.id === ref.mask) : -1;
    return index < 0 ? ref : { ...ref, mask: index };
  };
  if (isPlain(node.bind)) {
    const { from: _from, ...bind } = node.bind;
    node.bind = bind;
  }
  if (node.occlusion) node.occlusion = indexed(node.occlusion, masks);
  if (Array.isArray(node.masks)) node.masks = node.masks.map(({ id: _mask, ...mask }) => mask);
  if (Array.isArray(node.adjustments)) {
    node.adjustments = node.adjustments.map(({ id: _adjustment, ...item }) => (item.mask ? { ...item, mask: indexed(item.mask, value.masks) } : item));
  }
  if (Array.isArray(node.children)) {
    const within = value.type === "group" ? masks : null; // what is in a group on a photo is the photo's
    node.children = stripIds(node.children, value.type === "image" ? value.masks : within);
  }
  return node;
}
