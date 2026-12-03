// The editor's document: one JSON value for everything an edit is made of — the
// photos it uses, the templates it applied, and one artboard with its tree of
// layers. docs/edit-document.md, section 3, has the shape of every part. Nothing
// in the app reads it yet: the editor still runs on editorState and its array of
// layers (src/components/editor/doc/legacy.js goes between the two).
//
// Lengths on the artboard are in R, the short edge of the photo's content;
// sizes of what is attached to a photo are 1/1920 of its width. Nothing in a
// document depends on the rendition's pixels or on the window.
//
// Plain ESM with no DOM, like editGeometry.mjs, its only import: Vite bundles it
// into the renderer and the main process can require() it. Laying a document out
// needs text measured and images loaded, so it is not here.

import { cropFits, d4Dims, stableHash } from "./editGeometry.mjs";

export { stableHash };

export const DOC_SCHEMA = "afterframe.edit";
export const DOC_VERSION = 2; // 1 is editorState and its layers, which were never written anywhere
export const PROCESS_VERSION = 1; // what a layer's adjustments look like, section 3.6
export const DEFAULT_FEATHER = 0.08; // a depth mask's softness until the user changes it

export const DEFAULT_GEOMETRY = deepFreeze({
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
// `capability`: the flag (capabilities.mjs) a platform without it declares false.
export const ADJUSTMENT_KINDS = deepFreeze({
  "white-balance": { slot: 2, v: 1, implemented: false },
  exposure: { slot: 2, v: 1, implemented: false },
  tone: { slot: 3, v: 1, implemented: false },
  curve: { slot: 3, v: 1, implemented: false },
  hsl: { slot: 4, v: 1, implemented: false },
  lut: { slot: 5, v: 1, implemented: true, capability: "lut" },
  vignette: { slot: 6, v: 1, implemented: false },
  grain: { slot: 6, v: 1, implemented: false },
  sharpen: { slot: 6, v: 1, implemented: false },
});

export const MASK_KINDS = deepFreeze({
  depth: { v: 1, implemented: true, capability: "depth" },
  subject: { v: 1, implemented: false },
  linear: { v: 1, implemented: false },
  radial: { v: 1, implemented: false },
  brush: { v: 1, implemented: false },
});

export const SOURCE_KINDS = Object.freeze([
  "source", // one of the document's `sources`: a photo of the library
  "asset", // a file in <catalog>/edit-assets
  "brand-logo", "mockup", // shipped with the app
  // In a session only; saving a recipe copies them and makes them "asset".
  "blob", "library", "file", "personal-logo",
]);

export const COMPONENT_FORMATS = Object.freeze(["frame-builtin@1", "frame-user@1", "collage@1"]);
export const GROUP_KINDS = Object.freeze(["group", "clip"]);
export const SHAPE_KINDS = Object.freeze(["wash"]);
export const SLICE_KINDS = Object.freeze(["row"]);

// What a text layer's binding can name (frameRender.resolveTokens, formatExif).
export const BIND_TOKENS = Object.freeze(["camera_model", "lens_model", "date", "author"]);
export const BIND_EXIF_FIELDS = Object.freeze(["focal", "aperture", "shutter", "iso"]);

const NODE_TYPES = ["image", "text", "shape", "group", "instance"];
const ADJUSTMENT_LAYER = "adjustment"; // registered: a layer adjusting what is under it, not made yet
const SIZE_MODES = ["hug", "fixed"];
const FILL_KINDS = ["solid", "gradient", "derived"];
const SCALE_MODES = ["native", "width", "long-edge", "factor"];
const FITS = ["crop", "fill"];
const MATTE_KINDS = ["luminance"];
const COLLAGE_FORMAT = "collage@1";

// The sizes in a layer's style, all in one unit: 1/1920 of the width of what the
// layer is laid out on (a photo it is attached to), or of R on the artboard. An
// image's own size is `scale`, `width` or `height`, and its outline is in pixels
// of its picture, so neither is here. Whatever moves a layer from one basis to
// another reads this one table, today's layers too
// (src/components/editor/layerSizeFields.js).
export const LAYER_SIZE_FIELDS = deepFreeze({
  text: ["fontSize", "strokeWidth", "shadowX", "shadowY", "shadowBlur", "glowBlur"],
  image: ["shadowX", "shadowY", "shadowBlur", "glowBlur"],
});

function deepFreeze(value) {
  for (const member of Object.values(value)) if (isObject(member)) deepFreeze(member);
  return Object.freeze(value);
}

function isObject(value) {
  return value !== null && typeof value === "object";
}

const isPlain = (value) => isObject(value) && !Array.isArray(value);
const list = (value) => (Array.isArray(value) ? value : []);
const own = (object, key) => (isPlain(object) && Object.hasOwn(object, key) ? object[key] : undefined);

// ── Making parts ─────────────────────────────────────────────────────────────
// Each takes what is known and fills in the rest; anything else it is given
// stays on it.

export function createDoc(patch = {}) {
  return {
    schema: DOC_SCHEMA,
    version: DOC_VERSION,
    sources: {},
    components: {},
    artboards: [],
    ...patch,
    encode: { format: null, quality: 92, ...patch.encode },
  };
}

export function createArtboard(patch = {}) {
  const size = { mode: "hug", ...patch.size };
  return {
    name: null,
    driver: null,
    fill: null,
    slices: null,
    children: [],
    ...patch,
    size: size.mode === "hug"
      ? { target: patch.driver ?? null, aspect: null, ...size, pad: { top: 0, right: 0, bottom: 0, left: 0, ...size.pad } }
      : size,
    export: { ...patch.export, scale: { mode: "native", ...patch.export?.scale } },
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
    geometry: {
      ...DEFAULT_GEOMETRY,
      ...patch.geometry,
      orient: { ...DEFAULT_GEOMETRY.orient, ...patch.geometry?.orient },
      crop: { ...DEFAULT_GEOMETRY.crop, ...patch.geometry?.crop },
    },
    fit: patch.fit ?? "crop",
    process: patch.process ?? PROCESS_VERSION,
    adjustments: list(patch.adjustments).map((item) => (isPlain(item) ? { enabled: true, mask: null, strength: 1, ...item } : item)),
    masks: patch.masks ?? [],
    style: patch.style ?? null,
    ...attachable(patch),
    // Only a photo has layers of its own; an attached picture does not.
    ...(attached ? null : { children: patch.children ?? [] }),
  };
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

// A wash covers what it is in: the photo it is attached to, or the artboard.
export function createShapeLayer(patch = {}) {
  return { ...layerCommon(patch), type: "shape", shape: patch.shape ?? "wash", rotation: patch.rotation ?? 0 };
}

export function createGroup(patch = {}) {
  return { ...layerCommon(patch), type: "group", kind: patch.kind ?? "group", children: patch.children ?? [] };
}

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
 *  path }), the parent an artboard, a group or the photo it is attached to. */
export function walkNodes(doc, visit) {
  const walk = (parent, path) => {
    list(parent.children).forEach((node, i) => {
      if (!isPlain(node)) return;
      const at = `${path}.children[${i}]`;
      visit(node, { parent, path: at });
      walk(node, at);
    });
  };
  list(doc?.artboards).forEach((board, i) => { if (isPlain(board)) walk(board, `artboards[${i}]`); });
}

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
  if (raw.version > DOC_VERSION) return { doc: raw, readOnly: { reason: "newer-version", at: "version" } };
  const doc = createDoc(raw);
  doc.artboards = list(raw.artboards).map((board) => (isPlain(board) ? fillArtboard(board) : board));
  return { doc, readOnly: firstOf(unsupportedIn(doc, capabilities)) };
}

/** A stored document, brought to this version. There is only one so far (what
 *  the editor had before it was never stored), so this is the check that it is
 *  one, and normalizeDoc. */
export function migrateDoc(raw, options) {
  if (!isPlain(raw) || raw.schema !== DOC_SCHEMA) throw new TypeError("Not an edit document");
  if (!Number.isInteger(raw.version) || raw.version < DOC_VERSION) {
    throw new RangeError(`No such version of an edit document: ${raw.version}`);
  }
  return normalizeDoc(raw, options);
}

function firstOf(iterator) {
  const { value, done } = iterator.next();
  return done ? null : value;
}

function fillArtboard(board) {
  return createArtboard({ ...board, children: list(board.children).map((node) => fillNode(node, false)) });
}

function fillNode(raw, attached) {
  if (!isPlain(raw)) return raw;
  const inPhoto = raw.type === "image";
  const node = Array.isArray(raw.children)
    ? { ...raw, children: raw.children.map((child) => fillNode(child, inPhoto)) }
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

// What this app cannot draw or edit, as { reason, at }: kinds it does not know
// or has not made, newer versions of ones it has, and (given `capabilities`)
// what this build of it lacks.
function* unsupportedIn(doc, capabilities = null) {
  const lacks = (kind) => kind.capability && capabilities?.[kind.capability] === false;

  for (const [id, component] of Object.entries(isPlain(doc.components) ? doc.components : {})) {
    if (!COMPONENT_FORMATS.includes(component?.format)) yield { reason: "unknown-format", at: `components["${id}"].format` };
  }

  const boards = list(doc.artboards);
  if (boards.length > 1) yield { reason: "unsupported", at: "artboards" };
  for (const [i, board] of boards.entries()) {
    const at = `artboards[${i}]`;
    if (!SIZE_MODES.includes(board?.size?.mode)) yield { reason: "unsupported", at: `${at}.size.mode` };
    if (board?.fill && !FILL_KINDS.includes(board.fill.kind)) yield { reason: "unsupported", at: `${at}.fill.kind` };
    if (board?.slices && !SLICE_KINDS.includes(board.slices.kind)) yield { reason: "unsupported", at: `${at}.slices.kind` };
    if (board?.export && !SCALE_MODES.includes(board.export.scale?.mode)) yield { reason: "unsupported", at: `${at}.export.scale.mode` };
  }

  const nodes = [];
  walkNodes(doc, (node, { parent, path }) => nodes.push({ node, parent, path }));
  for (const { node, parent, path } of nodes) {
    if (node.type === ADJUSTMENT_LAYER) yield { reason: "adjustment-layer", at: path };
    else if (!NODE_TYPES.includes(node.type)) yield { reason: "unknown-node", at: path };
    if (node.blend !== undefined && node.blend !== "normal") yield { reason: "unsupported", at: `${path}.blend` };
    if (node.place?.of !== undefined && node.place.of !== "parent") yield { reason: "unsupported", at: `${path}.place.of` };
    if (node.type === "group" && !GROUP_KINDS.includes(node.kind)) yield { reason: "unknown-group", at: path };
    if (node.type === "shape" && !SHAPE_KINDS.includes(node.shape)) yield { reason: "unknown-node", at: `${path}.shape` };
    if (node.type === "text" && hasUnknownToken(node.bind)) yield { reason: "unknown-token", at: `${path}.bind` };
    if (node.type === "image") yield* unsupportedInImage(node, path, lacks);
    // Only a mask something refers to has to be worked out.
    if (parent.type === "image") yield* missingMask(node.occlusion, parent.masks, `${path}.occlusion`, lacks);
  }
}

function* unsupportedInImage(layer, path, lacks) {
  if (!SOURCE_KINDS.includes(layer.source?.kind)) yield { reason: "unknown-source", at: `${path}.source` };
  for (const [i, version] of list(layer.sourceVersions).entries()) {
    if (!SOURCE_KINDS.includes(version?.source?.kind)) yield { reason: "unknown-source", at: `${path}.sourceVersions[${i}]` };
  }
  if (!FITS.includes(layer.fit)) yield { reason: "unsupported", at: `${path}.fit` };
  if (layer.matte && !MATTE_KINDS.includes(layer.matte.kind)) yield { reason: "unsupported", at: `${path}.matte.kind` };
  if (layer.process > PROCESS_VERSION) yield { reason: "newer-process", at: `${path}.process` };
  if (layer.geometry?.warp != null) yield { reason: "warp", at: `${path}.geometry.warp` };
  for (const [i, adjustment] of list(layer.adjustments).entries()) {
    const at = `${path}.adjustments[${i}]`;
    const kind = own(ADJUSTMENT_KINDS, adjustment?.kind);
    if (!kind) yield { reason: "unknown-adjustment", at };
    else if (!kind.implemented) yield { reason: "unimplemented-adjustment", at };
    else if (adjustment.v > kind.v) yield { reason: "newer-adjustment", at };
    else if (lacks(kind)) yield { reason: "no-executor", at };
    yield* missingMask(adjustment?.mask, layer.masks, `${at}.mask`, lacks);
  }
  for (const [i, mask] of list(layer.masks).entries()) {
    const at = `${path}.masks[${i}]`;
    const kind = own(MASK_KINDS, mask?.kind);
    if (!kind) yield { reason: "unknown-mask", at };
    else if (!kind.implemented) yield { reason: "unimplemented-mask", at };
    else if (mask.v > kind.v) yield { reason: "newer-mask", at };
  }
}

function* missingMask(ref, masks, at, lacks) {
  const mask = ref && list(masks).find((item) => item?.id === ref.mask);
  const kind = mask && own(MASK_KINDS, mask.kind);
  if (kind && lacks(kind)) yield { reason: "mask-unavailable", at };
}

function hasUnknownToken(bind) {
  if (bind == null) return false;
  if (bind.exif) return list(bind.exif.fields).some((field) => !BIND_EXIF_FIELDS.includes(field));
  if (typeof bind.content !== "string") return true;
  return [...bind.content.matchAll(/\{(\w+)\}/g)].some(([, token]) => !BIND_TOKENS.includes(token));
}

// ── Checking ─────────────────────────────────────────────────────────────────

// An anchor is on its photo, to the slack a crop box has (cropFits): the centre
// of a layer at the very edge of a crop can be that far off it.
const ANCHOR_SLACK = 1e-3;
const REGION_SLACK = 1e-9;

const isNumber = (value) => typeof value === "number" && Number.isFinite(value);
const isPositive = (value) => isNumber(value) && value > 0;
const isPair = (value) => isPlain(value) && isPositive(value.w) && isPositive(value.h);
// { w, h } or "W:H" (imageMath.aspectRatioOf).
const isRatio = (value) => isPair(value)
  || (typeof value === "string" && /^\d+(\.\d+)?:\d+(\.\d+)?$/.test(value) && value.split(":").every((side) => Number(side) > 0));

/**
 * What is wrong with a document, as { path, code } (section 3.10); empty when it
 * is sound. Takes any value, an agent's included, and never throws.
 * @param {object} options
 *   transition: allow what is only in memory while the editor moves over to
 *     documents (section 3.13): `legacyFrame`, anchors off the photo, slices
 *     that are still today's split.
 *   forWrite: also refuse what this app does not draw, the registered kinds
 *     included (the codes are normalizeDoc's reasons).
 */
export function validateDoc(doc, { transition = false, forWrite = false } = {}) {
  const problems = [];
  const add = (path, code) => problems.push({ path, code });
  if (!isPlain(doc)) return [{ path: "", code: "not-a-document" }];

  if (doc.schema !== DOC_SCHEMA) add("schema", "schema");
  if (doc.version !== DOC_VERSION) add("version", "version");
  for (const [sid, source] of Object.entries(isPlain(doc.sources) ? doc.sources : {})) {
    if (!isPositive(source?.s1Aspect)) add(`sources["${sid}"].s1Aspect`, "s1-aspect");
  }
  if (list(doc.artboards).length !== 1) add("artboards", "artboard-count");

  const ids = new Set();
  walkNodes(doc, (node, { path }) => {
    if (typeof node.id !== "string" || !node.id) add(path, "node-id");
    else if (ids.has(node.id)) add(path, "duplicate-id");
    else ids.add(node.id);
  });
  list(doc.artboards).forEach((board, i) => {
    if (isPlain(board)) checkArtboard(board, `artboards[${i}]`, { doc, transition, add });
    else add(`artboards[${i}]`, "bad-node");
  });
  if (forWrite) for (const { reason, at } of unsupportedIn(doc)) add(at, reason);
  return problems;
}

function checkArtboard(board, path, { doc, transition, add }) {
  const children = list(board.children).filter(isPlain);
  const images = new Map(children.filter((node) => node.type === "image").map((node) => [node.id, node]));
  const driver = images.get(board.driver) || null;
  const size = isPlain(board.size) ? board.size : {};

  const instances = [];
  walkNodes({ artboards: [board] }, (node) => { if (node.type === "instance") instances.push(node); });
  const slotted = slotTargets(instances);

  if (board.driver != null && !driver) add(`${path}.driver`, "driver");
  if (size.mode === "hug") {
    if (board.driver == null) add(`${path}.driver`, "driver");
    if (driver && driver.fit !== "crop") add(`${path}.driver`, "driver-fit");
    if (driver && driver.rotation) add(`${path}.driver`, "driver-rotation");
    const target = instances.find((node) => node.id === size.target);
    if (driver && size.target !== board.driver && !(target && slotTargets([target]).has(board.driver))) add(`${path}.size.target`, "hug-target");
    if (!["top", "right", "bottom", "left"].every((edge) => isNumber(size.pad?.[edge]))) add(`${path}.size.pad`, "pad");
    if (size.aspect != null && !isRatio(size.aspect)) add(`${path}.size.aspect`, "size-aspect");
  } else if (size.mode === "fixed") {
    if (!isPair(size.aspect)) add(`${path}.size.aspect`, "size-aspect");
    checkFixed(board, path, { doc, add });
  }
  if (board.legacyFrame !== undefined && !transition) add(`${path}.legacyFrame`, "legacy-frame");
  checkSlices(board.slices, `${path}.slices`, { transition, add });

  const context = { doc, transition, add, images, slotted, driver, taken: new Set() };
  checkChildren(board, path, context);
  walkNodes({ artboards: [board] }, (node, { parent, path: at }) => {
    checkNode(node, parent, at.replace("artboards[0]", path), context);
  });
}

// The photos these instances' slots hold, by id.
function slotTargets(instances) {
  return new Set(instances.flatMap((node) => [...slotsOf(node)].map(([, id]) => id)));
}

// An instance's slots as [path, image id].
function* slotsOf(instance) {
  const slots = isPlain(instance.slots) ? instance.slots : {};
  if (slots.photo != null) yield ["slots.photo", slots.photo];
  for (const [key, id] of Object.entries(isPlain(slots.cells) ? slots.cells : {})) yield [`slots.cells["${key}"]`, id];
}

// A collage: one instance of a layout and the photos in its cells, which only
// the crop tells apart (the ratio it is held to is the cell's).
function checkFixed(board, path, { doc, add }) {
  const children = list(board.children);
  const collage = children.find((node) => node?.type === "instance" && own(doc.components, node.component)?.format === COLLAGE_FORMAT);
  if (!collage) add(path, "fixed-children");
  const cells = slotTargets(collage ? [collage] : []);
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

function checkSlices(slices, path, { transition, add }) {
  if (!isPlain(slices)) return;
  if (slices.legacy !== undefined && !transition) add(path, "slices-legacy");
  const { region } = slices;
  if (region == null) {
    // The default region is worked out from the artboard.
    if (!slices.auto && !slices.legacy) add(`${path}.region`, "slices-region");
    return;
  }
  const inside = (start, length) => isNumber(start) && isPositive(length) && start >= -REGION_SLACK && start + length <= 1 + REGION_SLACK;
  if (!inside(region.x, region.w) || !inside(region.y, region.h)) add(`${path}.region`, "slices-region");
}

function checkChildren(container, path, { add }) {
  list(container.children).forEach((node, i) => { if (!isPlain(node)) add(`${path}.children[${i}]`, "bad-node"); });
}

function checkNode(node, parent, path, context) {
  const { add } = context;
  checkChildren(node, path, context);
  if (node.blend !== "normal") add(`${path}.blend`, "blend");
  if (node.type === "image") checkImage(node, path, context);
  if (node.type === "instance") checkInstance(node, path, context);
  if (parent.type === "image") checkAttached(node, parent, path, context);
  else checkPlaced(node, parent, path, context);
}

function checkImage(layer, path, { doc, add }) {
  if (layer.source?.kind === "source" && !own(doc.sources, layer.source.sid)) add(`${path}.source`, "source");
  checkItems(layer.adjustments, `${path}.adjustments`, "adjustment", add);
  checkItems(layer.masks, `${path}.masks`, "mask", add);
  list(layer.adjustments).forEach((item, i) => checkMaskRef(item?.mask, layer.masks, `${path}.adjustments[${i}].mask`, add));
  if (!isSoundGeometry(layer.geometry)) {
    add(`${path}.geometry`, "geometry");
    return;
  }
  // The photo's shape is its source's. A picture whose shape the document does
  // not hold (a sticker) is only judged unturned, where any shape will do.
  const aspect = layer.source?.kind === "source" ? own(doc.sources, layer.source.sid)?.s1Aspect : null;
  if (!isPositive(aspect) && layer.geometry.angle) return;
  const s2 = d4Dims(layer.geometry.orient, isPositive(aspect) ? aspect : 1, 1);
  if (!layer.geometry.overflow && !cropFits(layer.geometry, s2)) add(`${path}.geometry.crop`, "crop-fits");
}

function isSoundGeometry(geometry) {
  const { orient, angle, crop } = isPlain(geometry) ? geometry : {};
  return [0, 1, 2, 3].includes(orient?.q) && typeof orient.flop === "boolean" && isNumber(angle)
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
  for (const [slot, id] of slotsOf(node)) {
    const image = images.get(id);
    if (!image) add(`${path}.${slot}`, "slot-target");
    else if (taken.has(id)) add(`${path}.${slot}`, "slot-shared");
    else if (slot !== "slots.photo" && image.fit !== "fill") add(`${path}.${slot}`, "cell-fit");
    taken.add(id);
  }
}

function checkAttached(node, parent, path, { transition, add }) {
  if (!["image", "text", "shape"].includes(node.type)) {
    add(path, "attached-type");
    return;
  }
  if (node.children !== undefined) add(`${path}.children`, "attached-children");
  checkMaskRef(node.occlusion, parent.masks, `${path}.occlusion`, add);
  if (node.type === "shape") return;
  const { u, v } = isPlain(node.anchor) ? node.anchor : {};
  if (!isNumber(u) || !isNumber(v)) {
    add(`${path}.anchor`, "anchor");
    return;
  }
  // Where the crop may leave the photo, so may what is on it.
  const offPhoto = [u, v].some((value) => value < -ANCHOR_SLACK || value > 1 + ANCHOR_SLACK);
  if (offPhoto && !transition && !parent.geometry?.overflow) add(`${path}.anchor`, "anchor-range");
}

const EDGES = { h: ["left", "center", "right"], v: ["top", "center", "bottom"] };

function checkPlaced(node, parent, path, { images, slotted, driver, add }) {
  if (node.occlusion != null) add(`${path}.occlusion`, "occlusion");
  const clip = node.type === "group" && node.kind === "clip";
  if (clip && !(isPositive(node.width) && isPositive(node.height))) add(path, "clip-size");
  // What has no place of its own: the photo the artboard hugs, one an instance
  // shows, a wash (it covers its parent), a group and an instance.
  const positioned = node.type === "text" || clip
    || (node.type === "image" && node !== driver && !(images.get(node.id) === node && slotted.has(node.id)));
  if (!positioned) return;
  const sound = ["h", "v"].every((axis) => EDGES[axis].includes(node.place?.[axis]?.edge) && isNumber(node.place[axis].d));
  if (!sound || node.place.of !== "parent") add(`${path}.place`, "place");
}

// ── Comparing ────────────────────────────────────────────────────────────────

/** The same edit? Key order and undefined members make no difference, numbers
 *  are exact. `sources` is left out: a RAW's better rendition replaces the one
 *  it opened with outside the history. So is a default split region, which is
 *  not an edit (editorStateModel.js splitEquals). */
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
  const isDefault = (slices) => slices.auto || !slices.region;
  const bothDefault = isDefault(x) && isDefault(y);
  return equal(x, y, (key, p, q) => {
    if (key === "auto" || key === "basis") return true;
    return key === "region" ? bothDefault || equal(p ?? null, q ?? null) : undefined;
  });
}

// `member(key, x, y)` may answer for one member of the outermost object.
function equal(x, y, member = null) {
  if (Object.is(x, y) || x === y) return true;
  if (Array.isArray(x) || Array.isArray(y)) return Array.isArray(x) && Array.isArray(y) && equalItems(x, y, equal);
  if (!isObject(x) || !isObject(y)) return false;
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((key) => member?.(key, x[key], y[key]) ?? equal(x[key], y[key]));
}

function equalItems(x, y, same) {
  if (!Array.isArray(x) || !Array.isArray(y)) return equal(x, y);
  return x.length === y.length && x.every((item, i) => same(item, y[i]));
}

/** A node (or an array of nodes) for a cache key: without the ids of nodes,
 *  adjustments and masks, which say nothing about the pixels, and with a
 *  reference to a mask as its place among the photo's masks. A reference to a
 *  mask that is not in `value` stays as it is: take the `children` or
 *  `adjustments` of the layer's result, not the result of them alone. */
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
  if (node.occlusion) node.occlusion = indexed(node.occlusion, masks);
  if (Array.isArray(node.masks)) node.masks = node.masks.map(({ id: _mask, ...mask }) => mask);
  if (Array.isArray(node.adjustments)) {
    node.adjustments = node.adjustments.map(({ id: _adjustment, ...item }) => (item.mask ? { ...item, mask: indexed(item.mask, value.masks) } : item));
  }
  if (Array.isArray(node.children)) node.children = stripIds(node.children, value.type === "image" ? value.masks : null);
  return node;
}
