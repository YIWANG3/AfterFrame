// What can be done to a document's frame: the template on its artboard, what the user
// changed of the template's elements, and what they put on the artboard beside it. As
// in commands.js a command that changes nothing returns the document itself, and
// asking for what cannot be done throws a RangeError.

import {
  BUILTIN_FRAME_FORMAT, USER_FRAME_FORMAT, createGroup, createImageLayer, createInstance, createShapeLayer, createTextLayer, isSoundId, valueEquals, walkNodes,
} from "../../../../shared/editDocument.mjs";
import { affine, makeFrames } from "../../../../shared/editGeometry.mjs";
import { FRAME_ID, PHOTO_ID } from "../../../../shared/editRecipe.mjs";
import { hasPad } from "../imageMath";
import { englishLabels, isLogo, nodeLabel } from "../layers/layerLabels";
import { resolveMockupSpec } from "../mockups";
import { bgUsesPhoto } from "../render/frameBackdrop";
import { templateLayoutUnit } from "../render/frameRender";
import { pinsAt } from "./boxes";
import { addAttached, boardOf, isTaken, patchBoard, patchPhoto, photoOf, removeNode, setBoardChildren, setNodeFields } from "./commands";
import { componentId, templateOfComponent } from "./components";
import { keepColors } from "./frameColors";
import { resolveArtboard } from "./layout";
import { leavesOn, placeIn, topmost, withChildren } from "./nodeTree";
import { sourceEntry } from "./photoSources";
import { logoRefOfPicture, pictureFromLegacy, pictureFromTemplate } from "./pictures";
import { cameraLogoKeys, elementKeys, resolveInstance } from "./resolveInstance";

const EDGES = ["top", "right", "bottom", "left"];
const NO_MARGINS = Object.freeze({ top: 0, right: 0, bottom: 0, left: 0 });

// ── What there is of it ──────────────────────────────────────────────────────

/** The instance of the template on the artboard, or null. */
export const frameOf = (doc) => boardOf(doc).children.find(({ type }) => type === "instance") ?? null;

/** And the document's copy of that template. */
export function componentOf(doc, frame = frameOf(doc)) {
  return (frame && doc.components[frame.component]) ?? null;
}

const isPlaced = ({ type, place }) => !!place && type !== "instance";

// What the template's instance and its elements are called ("frame/model"): theirs
// alone, whether a template is on or not yet.
const isFramesId = (id) => id === FRAME_ID || id.startsWith(`${FRAME_ID}/`);

/** What the user put on the artboard, in the order it is drawn. */
export const placedOf = (doc) => boardOf(doc).children.filter(isPlaced);

function frameIn(doc) {
  const frame = frameOf(doc);
  if (!frame) throw new RangeError("There is no template on the artboard");
  return frame;
}

const shapeOf = (doc) => sourceEntry(doc).s1Aspect;

// The photo's content, its short edge one R.
function contentOf(doc) {
  const { s3 } = makeFrames(photoOf(doc).geometry, { s1: { w: shapeOf(doc), h: 1 } });
  const short = Math.min(s3.w, s3.h);
  return { w: s3.w / short, h: s3.h / short };
}

/** How many R a template's 1 is on this photo, around this camera. One of the user's is
 *  in R itself. */
export function unitOf(doc, component, mockup) {
  if (component.origin !== "builtin") return 1;
  const { w, h } = contentOf(doc);
  const template = templateOfComponent(component);
  return templateLayoutUnit({ ...template, canvas: { ...template.canvas, mockup: mockup ?? undefined } }, w, h);
}

// The camera a template asks for, as it is for this photo. It is stored with its id
// settled: "auto" is another camera for another shape of the photo, and a crop or a
// turn is to keep the one there is.
function settledMockup(doc, spec, exif) {
  if (!spec) return null;
  const { w, h } = contentOf(doc);
  return resolveMockupSpec(spec, exif ?? {}, w, h);
}

const scaledPad = (pad, k) => Object.fromEntries(EDGES.map((edge) => [edge, (pad?.[edge] || 0) * k]));

// ── The template ─────────────────────────────────────────────────────────────

/** Without the templates nothing is of any more: one that was put on and taken away
 *  again is no edit. */
export function withUsedComponents(doc) {
  const used = new Set();
  walkNodes(doc, (node) => { if (node.type === "instance") used.add(node.component); });
  const left = Object.entries(doc.components).filter(([id]) => used.has(id));
  return left.length === Object.keys(doc.components).length ? doc : { ...doc, components: Object.fromEntries(left) };
}

// The ratio, or the photo's style, under a template: what it says of it (null for none),
// else the user's own. What the template before said is not the user's.
function keptUnder(component, before, key, now) {
  const says = component.def.canvas?.[key];
  if (says !== undefined) return says;
  const said = before?.def.canvas?.[key];
  return said !== undefined && valueEquals(said, now) ? null : now;
}

/** The ratio and the photo's style that are the user's own, whatever template is on: what
 *  one that says nothing of them keeps. { aspect, photo } */
export function ownCanvas(doc) {
  const before = componentOf(doc);
  const silent = { def: { canvas: {} } };
  return {
    aspect: keptUnder(silent, before, "aspect", boardOf(doc).size.aspect),
    photo: keptUnder(silent, before, "photo", photoOf(doc).style),
  };
}

/** The background as a template and the artboard's panel have one, `mode` for what it is, in
 *  a document. What a kind does not use stays on it: going back to a gradient finds the one
 *  the user had (ArtboardSection). { color } alone is a solid colour. */
export function fillOfBg(bg) {
  if (!bg) return null;
  const { mode, ...rest } = bg;
  if (mode === "palette" || mode === "blur") return { ...rest, kind: "derived", from: PHOTO_ID, mode };
  return { ...rest, kind: mode === "gradient" ? "gradient" : "solid" };
}

// A colour without a mode is a solid one, and none is white. One with a mode is kept
// whole: the artboard's panel keeps a gradient and a blur in a solid one, for when it is
// switched back. A copy, so the template's own stays as it is.
function fillOfTemplate(bg) {
  if (!bg?.mode) return fillOfBg({ color: bg?.color || "#ffffff" });
  const own = JSON.parse(JSON.stringify(bg));
  return fillOfBg(own.mode === "solid" ? { ...own, color: own.color || "#ffffff" } : own);
}

/**
 * Puts a template on, whole, in place of the one there is: what was changed of that
 * one's elements, and which were deleted, goes with it, though it be the same template.
 * What is the user's own on the artboard stays. The same template again keeps which of its
 * elements were detached (detachElement): those are on the artboard as nodes of their own,
 * and would be there twice. Another one is all of it.
 * @param {object} component  a template, as components.js makes it
 * @param {{ exif }} photo    its EXIF, for the camera the template asks for
 */
export function applyTemplate(doc, component, { exif } = {}) {
  const { children, size } = boardOf(doc);
  const photo = photoOf(doc);
  const old = frameOf(doc);
  let isClash = false;
  walkNodes(doc, (node) => { isClash ||= node !== old && isFramesId(node.id); });
  if (isClash) throw new RangeError(`Not an id of its own: ${FRAME_ID}`);
  const before = componentOf(doc);
  const canvas = component.def.canvas ?? {};
  const mockup = settledMockup(doc, canvas.mockup, exif);
  const id = componentId(component.def);
  const detached = old?.component === id && old.detached !== undefined ? { detached: old.detached } : null;
  const frame = createInstance({ id: FRAME_ID, component: id, slots: { photo: photo.id }, params: mockup ? { mockup } : {}, ...detached });

  const on = setBoardChildren(doc, old
    ? children.map((node) => (node === old ? frame : node))
    : children.flatMap((node) => (node === photo ? [node, frame] : [node])));
  const next = setNodeFields(patchBoard({ ...on, components: { ...doc.components, [id]: component } }, {
    fill: fillOfTemplate(canvas.bg),
    size: {
      ...size,
      pad: scaledPad(canvas.pad, unitOf(doc, component, mockup)),
      aspect: keptUnder(component, before, "aspect", size.aspect),
      target: mockup ? frame.id : photo.id,
    },
  }), photo.id, { style: keptUnder(component, before, "photo", photo.style) });
  return unlessSame(withUsedComponents(next), doc);
}

const unlessSame = (next, doc) => (valueEquals(next, doc) ? doc : next);

/**
 * Takes the template away, with the margins, the background, the ratio, the photo's
 * style and the camera.
 * @param {{ keepPlaced: boolean }} options  whether what the user put on the artboard
 *   stays. It has to be said: Clear is another thing to the user with and without it
 */
export function removeFrame(doc, { keepPlaced } = {}) {
  if (typeof keepPlaced !== "boolean") throw new RangeError("Whether what is on the artboard stays has to be said");
  const frame = frameOf(doc);
  const photo = photoOf(doc);
  // First what is hugged: an artboard around a camera would hug nothing.
  const size = { ...boardOf(doc).size, pad: { ...NO_MARGINS }, aspect: null, target: photo.id };
  let next = patchPhoto(patchBoard(doc, { size, fill: null }), { style: null });
  if (frame) next = removeNode(next, frame.id);
  if (!keepPlaced) next = setBoardChildren(next, boardOf(next).children.filter((node) => !isPlaced(node)));
  return unlessSame(withUsedComponents(next), doc);
}

// ── The background ───────────────────────────────────────────────────────────

const PHOTO_BG_PAD = 0.08;
const PHOTO_BG_STYLE = Object.freeze({ radius: 15, shadow: 45 });

/**
 * What another background changes of the canvas, as the artboard's panel and apply_frame
 * put it on. A background made from the photo needs room to show: with no margin yet (a
 * template's own counts, a ratio does not: it only widens one axis, and picking it before
 * or after the background ends the same) it gets one, and the photo soft corners and a
 * shadow unless it has a style, so it sits on it. Only when the background before was
 * not made from the photo: going from blur to colours keeps what the user had.
 * @param {object} canvas  { pad, bg, photo }, as canvasToLegacy has them
 * @param {object} bg      the new background, as canvasToLegacy has it
 * @returns {{ bg, pad?, photo? }}
 */
export function photoBgPatch(canvas, bg) {
  const patch = { bg };
  if (!bgUsesPhoto(bg) || bgUsesPhoto(canvas?.bg)) return patch;
  if (!hasPad(canvas?.pad)) patch.pad = { top: PHOTO_BG_PAD, right: PHOTO_BG_PAD, bottom: PHOTO_BG_PAD, left: PHOTO_BG_PAD };
  if (!canvas?.photo) patch.photo = { ...PHOTO_BG_STYLE };
  return patch;
}

// ── The camera around it ─────────────────────────────────────────────────────

/**
 * Another camera, or another way it is held: its margins are as many units of the new
 * one. A frame without one has none to change.
 * @param {object} patch  of the camera's spec (canvas.mockup)
 */
export function setMockup(doc, patch, { exif } = {}) {
  const frame = frameOf(doc);
  const before = frame?.params.mockup;
  if (!before) return doc;
  const mockup = settledMockup(doc, { ...before, ...patch }, exif) ?? before;
  const component = componentOf(doc);
  // The one that was drawn, which a stored camera the app has no more is not.
  const was = settledMockup(doc, before, exif) ?? before;
  const k = unitOf(doc, component, mockup) / unitOf(doc, component, was);
  return setNodeFields(withPad(doc, scaledBy(boardOf(doc).size.pad, k)), frame.id, { params: { ...frame.params, mockup } });
}

const scaledBy = (pad, k) => (k === 1 ? pad : scaledPad(pad, k));

function withPad(doc, pad) {
  const { size } = boardOf(doc);
  return pad === size.pad ? doc : patchBoard(doc, { size: { ...size, pad } });
}

/**
 * The margins of a frame around a camera, once the photo's geometry is another, or the
 * picture it is drawn from: how big the camera is, and a built-in template's unit with it,
 * goes by the shape of what it is around, and so do its margins, as the user left them.
 * Otherwise a narrow crop's words, which grow with the unit, are on the photo.
 * @param {object} out   the document with its new geometry, or its new source
 * @param {object} doc   it, before
 * @param {object} options
 *   head: the document of the history's current step. Margins that are that one's, seen
 *     on this crop, are worked out from that one's again: a crop that comes back has them
 *     as they were
 *   exif: the photo's, for the camera that is drawn on each geometry, as the layout has it
 */
export function withCameraPad(out, doc, { head = null, exif } = {}) {
  const frame = frameOf(out);
  const mockup = frame?.params.mockup;
  // An uncropped photo has the very same geometry on a picture of another shape.
  if (!mockup || (photoOf(out).geometry === photoOf(doc).geometry && shapeOf(out) === shapeOf(doc))) return out;
  const unitIn = (at) => unitOf(at, componentOf(out, frame), settledMockup(at, mockup, exif) ?? mockup);
  const padOf = (at) => boardOf(at).size.pad;
  const padFrom = (from, to) => scaledBy(padOf(from), unitIn(to) / unitIn(from));
  const isHeads = head && nearPads(padOf(doc), padFrom(head, doc));
  return withPad(out, padFrom(isHeads ? head : doc, out));
}

const nearPads = (a, b) => EDGES.every((edge) => Math.abs(a[edge] - b[edge]) <= 1e-9);

/** Whether there is a camera's logo: one of the template's elements that is not deleted, or
 *  one of the user's own, on the artboard or attached to the photo, in a group or not, whether
 *  or not the photo's camera has a picture for it now. Hidden or not: it is there again once it
 *  is shown, and one put in meanwhile would be one too many then. */
export function hasCameraLogo(doc) {
  const frame = frameOf(doc);
  const ofTemplate = frame && cameraLogoKeys(frame, componentOf(doc, frame)).some((key) => !frame.hidden.includes(key));
  return !!ofTemplate || [...leavesOn(doc, "board"), ...leavesOn(doc, "photo")].some(({ source }) => source?.kind === "brand-logo");
}

// ── The template's elements ──────────────────────────────────────────────────

/** What is changed of one element, all of it: null or {} for nothing. */
export function setOverride(doc, key, override) {
  const frame = frameIn(doc);
  const { [key]: _was, ...others } = frame.overrides;
  const overrides = override && Object.keys(override).length ? { ...others, [key]: override } : others;
  return setNodeFields(doc, frame.id, { overrides });
}

// What an element is when its override says nothing of it.
const UNCHANGED = { visible: true, locked: false };

/** Some of what is changed of one element: the rest of its override stays. A field that
 *  is undefined, or as the element is unchanged, is taken away, and the override with
 *  its last one. */
export function patchOverride(doc, key, patch) {
  const frame = frameIn(doc);
  const override = { ...(Object.hasOwn(frame.overrides, key) ? frame.overrides[key] : null) };
  for (const [field, value] of Object.entries(patch)) {
    if (value === undefined || (Object.hasOwn(UNCHANGED, field) && value === UNCHANGED[field])) delete override[field];
    else override[field] = value;
  }
  return setOverride(doc, key, override);
}

/** Whether an element is deleted. */
export function setHidden(doc, key, hidden) {
  const frame = frameIn(doc);
  if (frame.hidden.includes(key) === hidden) return doc;
  return setNodeFields(doc, frame.id, { hidden: hidden ? [...frame.hidden, key] : frame.hidden.filter((other) => other !== key) });
}

// What of an element's change is not a change of how it looks: whether it is shown, and
// locked. Restoring it leaves those.
const FLAGS = ["visible", "locked"];
const flagsOf = (override) => Object.fromEntries(Object.entries(override ?? {}).filter(([field]) => FLAGS.includes(field)));
const overrideOf = (frame, key) => (Object.hasOwn(frame.overrides, key) ? frame.overrides[key] : null);

/** One element as its template has it again, and back if it was deleted: one step. Its eye
 *  and lock stay. Nothing to restore is the document itself. */
export function restoreElement(doc, key) {
  const frame = frameIn(doc);
  return setHidden(setOverride(doc, key, flagsOf(overrideOf(frame, key))), key, false);
}

/** Some of an element's fields as its template has them again: one step. The rest of what is
 *  changed of it stays, where it is and its eye and lock too, but not the name of the style
 *  preset it was given: it no longer has that look. Nothing to restore is the document itself. */
export function restoreFields(doc, key, fields) {
  const override = overrideOf(frameIn(doc), key) ?? {};
  const changed = fields.filter((field) => Object.hasOwn(override, field));
  if (!changed.length) return doc;
  return patchOverride(doc, key, Object.fromEntries([...changed, "preset"].map((field) => [field, undefined])));
}

/** Every element as its template has it, and every deleted one back. Those detached stay
 *  the user's own: they are not the template's any more. */
export function restoreAll(doc) {
  const frame = frameIn(doc);
  const overrides = Object.fromEntries(Object.entries(frame.overrides).flatMap(([key, override]) => {
    const kept = flagsOf(override);
    return Object.keys(kept).length ? [[key, kept]] : [];
  }));
  return setNodeFields(doc, frame.id, { overrides, hidden: [] });
}

/** What kind of node a template's element is, { type, … }, for one that has no words or
 *  picture to be told by: a built-in's by its element, a user's by its saved layer. */
export function kindOfElement(component, key) {
  if (key === "scrim") return { type: "shape" };
  if (component?.format === BUILTIN_FRAME_FORMAT) {
    const el = (component.def.elements ?? []).find((item) => item?.key === key);
    return { type: el?.type === "logo" ? "image" : "text", source: el?.type === "logo" ? { kind: "brand-logo" } : null };
  }
  if (component?.format === USER_FRAME_FORMAT) {
    const saved = component.def.layers?.[Number(key.slice(1))];
    if (saved?.type === "overlay") return { type: "shape" };
    if (saved?.type === "sticker") return { type: "image", source: saved.logoRef ? { kind: "brand-logo" } : null };
    return { type: "text", text: saved?.text ?? "" };
  }
  return { type: "text" };
}

/**
 * The template's elements that are deleted, in its order: { key, label }, each called as
 * its row was (layers/layerLabels): by the words it would show on this photo, where
 * `layout` and `env` (resolveArtboard's) are given and it has some, else by what it is.
 */
export function deletedElementsOf(doc, { layout = null, env = {}, t = englishLabels } = {}) {
  const frame = frameOf(doc);
  const component = componentOf(doc, frame);
  if (!frame || !component) return [];
  const keys = elementKeys(component).filter((key) => frame.hidden.includes(key));
  const parts = keys.length && layout ? resolveInstance({ ...frame, hidden: [] }, component, layout, env) : [];
  return keys.map((key) => {
    const part = parts.find(({ element }) => element === key);
    return { key, label: nodeLabel(part ? { ...part, name: null } : kindOfElement(component, key), t) };
  });
}

/**
 * Whether an element can be made a node of the user's own (detachElement): { ok, reason },
 * the reason it cannot one of
 *   "scrim": a wash, which over the photo would cover what is left of the template;
 *   "logo-on-photo": a logo on the photo, for which nothing finds a picture there (only a
 *     logo on the artboard has one found, layout.js withLogo);
 *   "not-laid-out": it is not laid out: deleted, without words or a picture on this photo,
 *     or there is no template.
 * @param {object} layout  resolveArtboard's, with colours or without
 */
export function detachableOf(doc, layout, key) {
  const frame = frameOf(doc);
  const part = frame && layout?.resolved?.[frame.id]?.find(({ element }) => element === key);
  if (!part) return { ok: false, reason: "not-laid-out" };
  if (part.type === "shape") return { ok: false, reason: "scrim" };
  if (!part.place && part.type === "image" && isLogo(part)) return { ok: false, reason: "logo-on-photo" };
  return { ok: true, reason: null };
}

// What only the resolution has of an element: which it is, and the picture it found.
const RESOLVED_ONLY = ["id", "element", "src"];

// A logo of the user's is drawn from the pixels it has (pictures.js), as one they put on the
// artboard themselves is, and so is any logo on the photo; a camera's on the artboard the
// layout finds again (layout.js withLogo). `src`: the picture it is seen with. A data: URL
// goes in `blobs` where they are given, as a pasted one's does; else it stays a URL, as a
// template's does.
function picturePixels(part, src, blobs) {
  const isDrawnOfThem = part.source?.kind === "personal-logo" || (part.source?.kind === "brand-logo" && !part.place);
  if (!isDrawnOfThem || !src) return null;
  const saved = { stickerPath: src, logoRef: logoRefOfPicture(part) };
  return { pixels: (blobs ? pictureFromLegacy(saved, blobs) : pictureFromTemplate(saved)).pixels };
}

const MAKE = { text: createTextLayer, image: createImageLayer, shape: createShapeLayer };

// An element of `frame` as a node of the user's own: with its words, look, binding and
// picture, and its `place` where it has one. A text's `autoColor` is the part's: false where
// the template's colour is for the photo's pixels, or the user chose one (resolveInstance
// withOverride). So it is of a camera's logo they chose a colour for. Hidden with the
// instance, it is by itself. `seen`: the layout it is seen in, with the app's colours.
function nodeOfPart(part, frame, { seen, id, blobs }) {
  const fields = Object.fromEntries(Object.entries(part).filter(([field]) => !RESOLVED_ONLY.includes(field)));
  const isTinted = part.source?.kind === "brand-logo" && !!frame.overrides[part.element]?.tint;
  const { src } = seen.resolved[frame.id].find(({ element }) => element === part.element);
  return MAKE[part.type]({
    ...fields, ...picturePixels(part, src, blobs), ...(isTinted ? { autoColor: false } : null), ...(frame.visible === false ? { visible: false } : null), id,
  });
}

function checkIsFree(doc, id) {
  if (!isSoundId(id) || isFramesId(id) || isTaken(doc, id)) throw new RangeError(`Not an id of its own: ${id}`);
}

/**
 * An element made a node of the user's own, where it is and as it is drawn, in place of
 * the template's: one on the artboard goes right over the instance, pinned to the edges it
 * is nearest; one on the photo is attached to it, under what the user attached. Its words,
 * look, binding and picture go with it, and a text in a margin goes on taking its colour
 * from the background, unless one was chosen for it or it would not be the one it has now
 * (frameColors.keepColors). Its key is the instance's `detached`: the template no longer has
 * it, whatever is restored. What detachableOf says cannot be detached throws.
 * @param {object} options
 *   env: resolveArtboard's; seen: the layout of `doc` with it, with the app's colours
 *     (frameColors.withColors), which are of the background there is now: the node starts
 *     from the template's own, and has one of them only where it would not be given it
 *   id: the node's, its own: not a template's ("frame/…")
 *   blobs: the document's pixels (blobStore), for a logo of the user's; may be left out
 */
export function detachElement(doc, key, { env, seen, id, blobs = null }) {
  const layout = resolveArtboard(doc, env);
  const { ok, reason } = detachableOf(doc, layout, key);
  if (!ok) throw new RangeError(`Not an element to detach (${reason}): ${key}`);
  checkIsFree(doc, id);
  const frame = frameOf(doc);
  const part = layout.resolved[frame.id].find(({ element }) => element === key);
  const node = nodeOfPart(part, frame, { seen, id, blobs });
  let out;
  if (part.place) {
    const box = layout.boxes[part.id];
    const [x, y] = affine.apply(box.matrix, [0.5, 0.5]);
    const [a, c, , b, d] = box.matrix;
    const place = pinsAt({ x, y }, { w: Math.hypot(a, b), h: Math.hypot(c, d) }, part.rotation ?? 0, { x: 0, y: 0, ...layout.size });
    const { children } = boardOf(doc);
    const at = children.indexOf(frame) + 1;
    out = setBoardChildren(doc, [...children.slice(0, at), { ...node, place }, ...children.slice(at)]);
  } else {
    out = addAttached(doc, { layerId: photoOf(doc).id, node, index: 0 });
  }
  const detached = [...(frame.detached ?? []), key];
  const alone = setNodeFields(setOverride(out, key, null), frame.id, { detached });
  return keepColors(alone, new Map([[part.id, id]]), seen, env);
}

/** Why the template's instance cannot be made nodes of the user's own (detachFrame), null
 *  where it can: "none": there is none, or not its template; "camera": it has the photo on a
 *  camera's display, which is nothing without it; "notLaidOut". `layout`: resolveArtboard's,
 *  with colours or without. */
export function whyFrameStays(doc, layout) {
  const frame = frameOf(doc);
  if (!componentOf(doc, frame)) return "none";
  if (frame.params.mockup) return "camera";
  return layout.photo ? null : "notLaidOut";
}

/**
 * Everything of the template made nodes of the user's own, where it is and as it is drawn,
 * and the instance gone: what is on the artboard in its place there, in a group of the
 * template's name where there is more than one, each pinned as the template pins it; what is
 * on the photo attached to it, a wash too, under what the user attached. The margins, the
 * background and the photo's style, which are the document's own, stay. What was changed of
 * an element is its look. There is none of one that is deleted, detached before, emptied of
 * its words, or that this photo has nothing for. Hidden or locked with the instance, each is
 * by itself.
 *
 * The document itself where it cannot be done (whyFrameStays).
 * @param {object} options
 *   env, seen, blobs: as detachElement's
 *   idOf(key, taken): the id of what the element becomes, none of the document's nor of
 *     `taken`, a Set
 *   name, groupId: the group's, where there is one
 */
export function detachFrame(doc, { env, seen, idOf, blobs = null, name = null, groupId }) {
  const layout = resolveArtboard(doc, env);
  if (whyFrameStays(doc, layout)) return doc;
  const frame = frameOf(doc);
  const made = new Map();
  const taken = new Set([groupId]);
  const nodes = layout.resolved[frame.id].filter(({ type, text }) => type !== "text" || text !== "").map((part) => {
    const id = idOf(part.element, taken);
    checkIsFree(doc, id);
    if (taken.has(id)) throw new RangeError(`Not an id of its own: ${id}`);
    taken.add(id);
    made.set(part.id, id);
    const node = nodeOfPart(part, frame, { seen, id, blobs });
    return frame.locked ? { ...node, locked: true } : node;
  });
  const onBoard = nodes.filter(({ place }) => place);
  const inItsPlace = onBoard.length > 1 ? [createGroup({ id: groupId, name, children: onBoard })] : onBoard;
  if (onBoard.length > 1) checkIsFree(doc, groupId);

  const { size, driver, children } = boardOf(doc);
  const board = patchBoard(doc, { size: size.target === frame.id ? { ...size, target: driver } : size });
  const without = setBoardChildren(board, children.flatMap((node) => (node === frame ? inItsPlace : [node])));
  const out = withChildren(without, driver, [...nodes.filter(({ place }) => !place), ...photoOf(doc).children]);
  return keepColors(withUsedComponents(out), made, seen, env);
}

/** What was made of it, of the document before and after, for it to be selected: the group,
 *  if there is one, and what is on the photo, in the order they are drawn. */
export function detachedIn(before, after) {
  const idsIn = (doc) => {
    const ids = [];
    walkNodes(doc, ({ id }) => ids.push(id));
    return ids;
  };
  const there = new Set(idsIn(before));
  return topmost(after, idsIn(after).filter((id) => !there.has(id)));
}

// ── What is the user's own on the artboard ───────────────────────────────────

const PLACEABLE = ["image", "text"];

/** Puts a node on the artboard, over the others. */
export function addPlaced(doc, node) {
  if (!PLACEABLE.includes(node.type) || !node.place) throw new RangeError(`Not a node to put on the artboard: ${node.type}`);
  checkIsFree(doc, node.id);
  return setBoardChildren(doc, [...boardOf(doc).children, node]);
}

/** The artboard with another node in place of the one of its id, in a group there too. */
export function replaceOnBoard(doc, node) {
  const { side, parent } = placeIn(doc, node.id) ?? {};
  if (side !== "board" || !parent) return doc;
  return withChildren(doc, parent.id, parent.children.map((other) => (other.id === node.id ? node : other)));
}
