// What a template instance draws on its photo (docs/edit-document.md, 7.3): the
// template's elements as nodes, each with the key of its element, with what the
// user changed of them and without those they deleted or detached.
//
// resolveBuiltin is what render/frameRender.js's buildFrameLayers was, in the
// artboard's own lengths; layout.test.js holds the two together, the old one frozen
// (doc/testing/frozenFrameRender.js) since R2 drew frames by the render plan.
//
// A node with a `place` is on the artboard; one without is on the instance's
// photo, under what the user attached to it. The ones on the photo are placed
// like the others and then attached, where they are: a photo under a margin can
// have an anchor outside [0, 1]. A wash covers the photo.

import {
  BUILTIN_FRAME_FORMAT, EDITED_PICTURE_PROCESS, USER_FRAME_FORMAT, createImageLayer, createShapeLayer, createTextLayer, isShape, isWash,
} from "../../../../shared/editDocument.mjs";
import { affine } from "../../../../shared/editGeometry.mjs";
import { FRAME_FONTS } from "../frameTemplates";
import { extent, logoRefOf, tokenSourceOf } from "../frameUserTemplates";
import { layerSize, scaledSizes, sizeFieldsOf } from "../layerSizeFields";
import { bgUsesPhoto } from "../render/frameBackdrop";
import { logoHeightFor } from "../render/frameLogos";
import { coveredFieldsFromLogoVariants, fitLogoBounds, formatExif, layoutRef, resolveTokens } from "../render/frameRender";
import { withMockupFor } from "../render/mockupRender";
import { lookOfKind } from "../shapes";
import { createDefaultLayer, createOverlayLayer, createStickerLayer, withStoredFill } from "../textState";
import { boundWords, exifFields, exifOf, inFont, isLogoUnread, logoImage, logoNeed, naturalSize, profileOf } from "./bindings";
import { PX_PER_R, nodeSize, placedCentre } from "./boxes";
import { scaledNodeSizes } from "./nodeSizes";
import { isHandwriting, logoPicture, logoRefOfPicture, pictureFromTemplate } from "./pictures";

const RESOLVERS = new Map([[BUILTIN_FRAME_FORMAT, resolveBuiltin], [USER_FRAME_FORMAT, resolveUser]]);
const BANDS = ["top", "right", "bottom", "left"];

// A document's template is its own copy: nothing fills in what it leaves out.
const elementsOf = ({ elements }) => (elements ?? []).map((el) => ({
  ...el, anchor: el.anchor ?? {}, ...(el.type === "exif" ? { fields: exifFields(el.fields) } : null),
}));
const layersOf = ({ layers }) => layers ?? [];

const overrideOf = ({ overrides }, key) => (Object.hasOwn(overrides, key) ? overrides[key] : undefined);

/**
 * An instance's nodes on the artboard it is laid out on.
 * @param {object} node       the instance
 * @param {object} component  the document's copy of its template
 * @param {object} layout     resolveArtboard's, as far as the instances: without
 *   boxes, texts, logos and resolved
 * @param {object} env        resolveArtboard's
 * @param {object} options
 *   onBoard: those on the photo as they are placed on the artboard, before they are attached to
 *     the photo: with their `place` and their sizes in R, which is what an override says of them
 * @returns {object[]} in drawing order; `element` is the key, the id the instance's and the key
 */
export function resolveInstance(node, component, layout, env, { onBoard = false } = {}) {
  const { photo } = layout;
  const resolve = RESOLVERS.get(component?.format);
  // A frame is the driver's. A collage's cells are not laid out yet (U5).
  if (!photo || !resolve || (node.slots.photo ?? layout.driver) !== layout.driver) return [];
  const { w, h } = photo.box;
  const template = withMockupFor(
    { ...component.def, canvas: { ...component.def.canvas, mockup: node.params.mockup ?? null } }, exifOf(env, photo.sid), w, h,
  );
  const ctx = {
    env, layout, photo, template,
    overrideOf: (key) => overrideOf(node, key),
    camera: layout.mockups[node.id]?.camera ?? null,
  };
  // Neither what was deleted nor what was made a node of the user's own (`detached`).
  const gone = new Set([...node.hidden, ...(node.detached ?? [])]);
  return resolve(ctx)
    .filter(({ element }) => !gone.has(element))
    .map(({ element, onPhoto, ...resolved }) => {
      const changed = withOverride(resolved.node, ctx.overrideOf(element));
      return { ...(onPhoto && !onBoard ? onThePhoto(changed, ctx) : changed), id: `${node.id}/${element}`, element };
    });
}

/**
 * What an instance's template may need on its photo, whether it comes to it or
 * not: { logos, texts, stickers } (layout.needsResources). A line may be left out
 * for a lockup that has not loaded, or a camera of another maker; the one that is
 * then left takes the look of its group's first.
 */
export function instanceNeeds(node, component, { driver, sids }, env) {
  const needs = { logos: [], texts: [], stickers: [] };
  const ctx = { env, photo: { sid: sids[driver] ?? null }, layout: { sids } };
  const logo = (picture, override, style) => needs.logos.push(needOf(chosenPicture(picture, override), ctx, style));
  const text = (look, words, override) => { if (words.text) needs.texts.push({ ...look, ...stripped(override), text: words.text }); };
  if (component?.format === BUILTIN_FRAME_FORMAT) {
    const elements = elementsOf(component.def);
    for (const [i, el] of elements.entries()) {
      const override = overrideOf(node, el.key);
      if (el.type === "logo") {
        logo(logoPicture(logoRefOf(el)), override, el.style);
        continue;
      }
      const words = wordsOf(override, tokenSourceOf(el), elementWords(el, ctx), ctx);
      const above = el.group ? elements.slice(0, i).filter((other) => other.type !== "logo" && other.group === el.group) : [];
      for (const style of [el.style, ...above.map((other) => ({ ...el.style, ...other.style }))]) text(fontLook(style ?? {}), words, override);
    }
  } else if (component?.format === USER_FRAME_FORMAT) {
    layersOf(component.def).forEach((saved, i) => {
      const override = overrideOf(node, `l${i}`);
      if (saved.type === "overlay" || saved.type === "shape") return;
      if (saved.type !== "sticker") text(saved, userWords(saved, override, ctx), override);
      else if (saved.logoRef) logo(logoPicture(saved.logoRef), override);
      else {
        const picture = pictureFromTemplate(saved);
        if (!isHandwriting(picture)) needs.stickers.push(picture.source);
      }
    });
  }
  return needs;
}

// The logos of a template: { key, picture, style }, the picture as the template has it.
function logosOf(component) {
  if (component?.format === BUILTIN_FRAME_FORMAT) {
    return elementsOf(component.def).flatMap((el) => (el.type === "logo" ? [{ key: el.key, picture: logoPicture(logoRefOf(el)), style: el.style }] : []));
  }
  if (component?.format !== USER_FRAME_FORMAT) return [];
  return layersOf(component.def).flatMap(({ logoRef }, i) => (logoRef ? [{ key: `l${i}`, picture: logoPicture(logoRef) }] : []));
}

/**
 * What each of an instance's logos that are to be seen is drawn of, by its key: a layout's
 * wantedLogos. Takes what instanceNeeds does.
 */
export function wantedLogos(node, component, { driver, sids }, env) {
  const ctx = { env, photo: { sid: sids[driver] ?? null }, layout: { sids } };
  return Object.fromEntries(logosOf(component).flatMap(({ key, picture, style }) => {
    const override = overrideOf(node, key);
    if (node.hidden.includes(key) || node.detached?.includes(key) || override?.visible === false) return [];
    const chosen = chosenPicture(picture, override);
    if (!logoRefOfPicture(chosen)) return []; // of a kind of a later version
    const need = needOf(chosen, ctx, style);
    return need || isLogoUnread(env, sidOf(chosen.source.bind, ctx)) ? [[key, need]] : [];
  }));
}

/** The keys of a template's elements, deleted ones too: a built-in one's scrim is one. */
export function elementKeys(component) {
  if (component?.format === BUILTIN_FRAME_FORMAT) {
    return [...(component.def.canvas?.scrim ? ["scrim"] : []), ...elementsOf(component.def).map(({ key }) => key)];
  }
  if (component?.format === USER_FRAME_FORMAT) return layersOf(component.def).map((_, i) => `l${i}`);
  return [];
}

/**
 * The keys of an instance's elements that are a camera's logo as it has them (an element
 * can be given another picture), whether or not the photo's camera has one, and whether
 * or not they are deleted.
 */
export function cameraLogoKeys(node, component) {
  const isCameras = ({ key, picture }) => chosenPicture(picture, overrideOf(node, key)).source?.kind === "brand-logo";
  return logosOf(component).filter(isCameras).map(({ key }) => key);
}

// ── Built-in templates ───────────────────────────────────────────────────────

/**
 * Is a built-in template's text over the photo's pixels: on the photo, or on a
 * background made from it? One the user chose for a template that has another is not
 * meant: its text keeps the template's colour, as far as that reads (frameColors).
 */
export function isOverPhoto({ family, canvas }, derivedFill) {
  return family === "overlay" || (derivedFill && bgUsesPhoto(canvas.bg));
}

function resolveBuiltin(ctx) {
  const { template, layout, photo, camera } = ctx;
  const { size } = layout;
  const elements = elementsOf(template);
  const overPhoto = isOverPhoto(template, layout.derivedFill);
  // Every fraction in a template is of this.
  const unit = Math.max(layoutRef(photo.box.w, photo.box.h), camera ? layoutRef(camera.width, camera.height) : 0);

  // The logo slots first: a lockup may hold a field of the EXIF already (Luna
  // Ultra's has the model), and a slot with nothing in it lets the other stand
  // alone (soloAnchor).
  const logos = elements.map((el) => (el.type === "logo" ? logoOf(logoPicture(logoRefOf(el)), ctx.overrideOf(el.key), ctx, el.style) : null));
  const filled = logos.filter((logo) => logo?.image);
  const covered = coveredFieldsFromLogoVariants(filled.map((logo) => logo.variant));
  const solo = template.family === "dual" && filled.length === 1;

  const words = elements.map((el) => {
    if (el.type === "logo") return null;
    return wordsOf(ctx.overrideOf(el.key), tokenSourceOf(el), elementWords(el, ctx, covered), ctx);
  });
  // A line the user emptied keeps its place: what is typed next is this line's.
  const isSaid = (i) => !!words[i]?.text || !!words[i]?.typed;
  const stacks = stackGroups(elements, isSaid);

  const places = elements.map((el, i) => {
    const own = solo && el.soloAnchor ? { ...el.anchor, ...el.soloAnchor } : el.anchor;
    const anchor = { ...own, dy: (own.dy ?? 0) + (stacks.get(i)?.dy ?? 0) };
    return { anchor, at: anchorPoint(anchor, layout, unit) };
  });
  // How far up or down the lines are that are in a column with this one.
  const besideOf = (i) => places.flatMap(({ anchor, at }, k) => (
    isSaid(k) && anchor.region === places[i].anchor.region && at.align === places[i].at.align ? [at.y - places[i].at.y] : []
  ));

  const nodes = elements.flatMap((el, i) => {
    const { anchor, at } = places[i];
    let node = null;
    if (logos[i]?.image?.src) node = builtinLogo(el, logos[i], { at, anchor, unit, ctx, beside: besideOf(i) });
    else if (isSaid(i)) node = builtinText(stacks.get(i)?.style ?? el.style ?? {}, words[i], { at, unit, ctx, family: ctx.overrideOf(el.key)?.fontFamily, overPhoto });
    return node ? [{ element: el.key, onPhoto: !BANDS.includes(anchor.region), node: pinned(node, at.align, size) }] : [];
  });
  const scrim = template.canvas.scrim ? [{ element: "scrim", node: washFrom(createOverlayLayer(template.canvas.scrim), null) }] : [];
  return [...scrim, ...nodes];
}

function elementWords(el, { env, photo }, covered) {
  const exif = exifOf(env, photo.sid);
  return el.type === "exif"
    ? formatExif(el.fields, exif, { labeled: el.labeled, sep: el.sep })
    : resolveTokens(el.content, exif, profileOf(env), covered);
}

// Elements of a group are centred as one about the anchor they share, without the
// lines the photo has no words for. One left alone that is not the group's first
// takes the first's look.
function stackGroups(elements, isSaid) {
  const groups = new Map();
  elements.forEach((el, i) => {
    if (!el.group || el.type === "logo") return;
    if (!groups.has(el.group)) groups.set(el.group, []);
    groups.get(el.group).push(i);
  });
  const stacks = new Map();
  for (const members of groups.values()) {
    const lines = members.filter(isSaid);
    const promoted = lines.length === 1 && lines[0] !== members[0];
    const styleOf = (i) => (promoted ? { ...elements[i].style, ...elements[members[0]].style } : elements[i].style);
    const heights = lines.map((i) => (styleOf(i)?.size || 0.02) * 1.6);
    let y = -heights.reduce((sum, h) => sum + h, 0) / 2;
    lines.forEach((i, k) => {
      stacks.set(i, { dy: y + heights[k] / 2, style: styleOf(i) });
      y += heights[k];
    });
  }
  return stacks;
}

// Where an anchor is on the artboard, and the side of it that what stands there
// is aligned by.
function anchorPoint(anchor, { size, bands }, unit) {
  const inset = (anchor.inset ?? 0.05) * unit;
  const dy = (anchor.dy ?? 0) * unit;
  const dx = (anchor.dx ?? 0) * unit;
  const along = (top, bottom) => {
    if (typeof anchor.v === "number") return anchor.v;
    return anchor.v === "top" ? top : anchor.v === "bottom" ? bottom : 0.5;
  };
  // A strip beside the photo: centred across it, anywhere down the artboard.
  if (anchor.region === "left" || anchor.region === "right") {
    const start = anchor.region === "left" ? 0 : size.w - bands.right;
    const across = anchor.h === "left" ? 0.3 : anchor.h === "right" ? 0.7 : 0.5;
    return { x: start + bands[anchor.region] * across + dx, y: size.h * along(0.12, 0.88) + dy, align: "center" };
  }
  const top = anchor.region === "bottom" ? size.h - bands.bottom : 0;
  const height = anchor.region === "top" || anchor.region === "bottom" ? bands[anchor.region] : size.h;
  const y = top + height * along(0.32, 0.68) + dy;
  if (anchor.h === "left") return { x: inset + dx, y, align: "left" };
  if (anchor.h === "right") return { x: size.w - inset + dx, y, align: "right" };
  return { x: size.w / 2 + dx, y, align: "center" };
}

// In 1/1920 of the artboard's width, as a layer's sizes are (layerSizeFields.js).
const LOGO_ON_PHOTO_SHADOW = Object.freeze({ shadow: true, shadowColor: "#000000", shadowOpacity: 45, shadowBlur: 10, shadowX: 0, shadowY: 0 });

// Where a lockup the user picked is, and how tall, where the template has one line or a compact
// mark, `was` tall: as tall as there is room for, between the edges of what it is in and the lines
// above and below it (`beside`), of the way to which it has a part. It grows away from those.
const [IN_BAND, ON_PHOTO, TO_LINE] = [0.1, 0.02, 0.4];
function roomFor(height, was, { at, anchor, beside, ctx: { layout: { size, bands } } }) {
  const isBand = anchor.region === "top" || anchor.region === "bottom";
  const from = anchor.region === "bottom" ? size.h - bands.bottom : 0;
  const all = isBand ? bands[anchor.region] : size.h;
  const free = all * (isBand ? IN_BAND : ON_PHOTO);
  const [over, under] = [beside.filter((dy) => dy < 0), beside.filter((dy) => dy > 0)];
  const past = (dy) => was / 2 + TO_LINE * Math.max(0, Math.abs(dy) - was / 2);
  const top = over.length ? at.y - past(Math.max(...over)) : from + free;
  const bottom = under.length ? at.y + past(Math.min(...under)) : from + all - free;
  const h = Math.max(was, Math.min(height, bottom - top));
  const kept = (h - was) / 2;
  const y = at.y + (under.length && !over.length ? -kept : over.length && !under.length ? kept : 0);
  return { height: h, y: Math.max(top + h / 2, Math.min(bottom - h / 2, y)) };
}

function builtinLogo(el, { image, variant, own, ...picture }, { at, anchor, unit, ctx, beside }) {
  const { size } = ctx.layout;
  const natural = naturalSize(image) ?? { w: variant?.aspect || 1, h: 1 };
  const aspect = natural.w / natural.h;
  const inStrip = anchor.region === "left" || anchor.region === "right";
  // A wide mark does not fit across a strip, and reads along it.
  const rotation = inStrip && aspect > 1.6 ? 90 : el.style?.rotation ?? 0;
  const isPicked = !!own && own.id !== variant?.id;
  const heightOf = (mark, how) => (el.style?.size || 0.05) * logoHeightFor(mark, el, how) * unit;
  let [height, y] = [heightOf(variant, { isPicked }), at.y];
  if (isPicked && variant?.kind === "lockup") {
    if (inStrip) height = Math.min(height, (0.8 * ctx.layout.bands[anchor.region]) / (rotation === 90 ? 1 : aspect));
    else ({ height, y } = roomFor(height, heightOf(own), { at, anchor, beside, ctx }));
  }
  const fitted = fitLogoBounds({
    x: at.x / size.w, y: y / size.h, aspect, rotation, outW: size.w, outH: size.h,
    scale: (height * aspect) / size.w,
    clampY: inStrip, edgeInsetY: inStrip ? (0.015 * unit) / size.h : 0,
  });
  const half = (fitted.w * size.w) / 2;
  // On the photo a light mark has a soft shadow to read on a bright one, as the frame
  // renderer always gave it. In a margin it is recoloured for the background instead.
  const shadow = BANDS.includes(anchor.region) ? null : LOGO_ON_PHOTO_SHADOW;
  const node = logoNode(createStickerLayer({}, { rotation, opacity: el.style?.opacity ?? 100, ...shadow }), { image, natural, ...picture }, ctx);
  return {
    node: { ...node, height: (fitted.scale * size.w) / aspect },
    centre: { x: at.x + (at.align === "left" ? half : at.align === "right" ? -half : 0), y: fitted.y * size.h },
    size: { w: fitted.scale * size.w, h: (fitted.scale * size.w) / aspect },
  };
}

const fontLook = (style) => ({
  fontFamily: FRAME_FONTS[style.font] ?? FRAME_FONTS.grotesk,
  fontWeight: style.weight ?? 400,
  italic: !!style.italic,
});

function builtinText(style, words, { at, unit, ctx, family, overPhoto }) {
  const { env, template, layout: { size } } = ctx;
  const look = fontLook(style);
  const fontSize = (style.size || 0.02) * unit; // R
  const shown = textIn(words, family ?? look.fontFamily, env);
  const colors = overPhoto
    ? overPhotoColors({ x: at.x - 0.17 * size.w, y: at.y - 0.8 * fontSize, w: 0.34 * size.w, h: 1.6 * fontSize }, env)
    // The shadow of one made for such a background stays when the background is changed.
    : { fillColor: style.color || "#141414", shadow: bgUsesPhoto(template.canvas.bg), shadowColor: "#000000" };
  const layer = createDefaultLayer({
    ...look,
    tracking: style.tracking ?? 0,
    opacity: style.opacity ?? 100,
    rotation: style.rotation ?? 0,
    ...colors,
    fontSize: (fontSize / size.w) * PX_PER_R,
    shadowOpacity: 38,
    shadowBlur: (fontSize / size.w) * PX_PER_R * 0.4,
    shadowX: 0,
    shadowY: 0,
  });
  const node = textNode(layer, shown, { ...ctx, autoColor: !overPhoto });
  const measured = nodeSize(node, { measure: env.measure });
  const toCentre = at.align === "left" ? measured.w / 2 : at.align === "right" ? -measured.w / 2 : 0;
  return { node, centre: { x: at.x + toCentre, y: at.y }, size: measured };
}

// Text over the photo's pixels is black or white by what is behind it, with a
// soft shadow of the other. White where that is not known (yet).
function overPhotoColors(rect, env) {
  const luminance = env.sampleBase?.(rect) ?? null;
  const dark = luminance === null || luminance < 0.55;
  return { fillColor: dark ? "#ffffff" : "#141414", shadow: true, shadowColor: dark ? "#000000" : "#ffffff" };
}

// What is aligned to a side keeps that side when its words or its size change.
function pinned({ node, centre, size: { w, h } }, align, size) {
  const { ew } = extent(w, h, node.rotation);
  const pin = {
    left: { edge: "left", d: centre.x - ew / 2 },
    right: { edge: "right", d: size.w - centre.x - ew / 2 },
    center: { edge: "center", d: centre.x - size.w / 2 },
  }[align];
  return { ...node, place: { h: pin, v: { edge: "center", d: centre.y - size.h / 2 }, of: "parent" } };
}

// ── User templates ───────────────────────────────────────────────────────────
// Ported from layersFromTemplate (testing/layersFromTemplate.js), which the tests hold it to.
// A saved layer has no key: it is called by its place in the template.

function resolveUser(ctx) {
  return layersOf(ctx.template).flatMap((saved, i) => {
    const element = `l${i}`;
    const override = ctx.overrideOf(element);
    if (saved.type === "overlay") return [{ element, node: washFrom(createOverlayLayer(saved), saved.sourceLabel ?? null) }];
    const { pin, heightS, sizeS, sourceLabel = null, ...style } = saved;
    const look = { ...style, ...outputSizes(saved, ctx.layout.size) };
    if (saved.type === "shape" && !isShape(saved)) return []; // of a kind of a later version
    const node = saved.type === "shape" ? userShape(look, sourceLabel, ctx) : saved.type === "sticker"
      ? userSticker(look, { name: sourceLabel, height: heightS || 0 }, ctx, override)
      : userText(look, sourceLabel, ctx, override);
    return node ? [{ element, node: { ...node, place: { h: pin?.h ?? CENTRED, v: pin?.v ?? CENTRED, of: "parent" } } }] : [];
  });
}

const CENTRED = Object.freeze({ edge: "center", d: 0 });

// A saved layer's sizes against the output's width: from the short edges it has
// them in, else (a template saved before it had a field there) its style's own.
function outputSizes(saved, size) {
  return Object.fromEntries(sizeFieldsOf(saved).map((field) => [
    field, saved.sizeS?.[field] != null ? (saved.sizeS[field] / size.w) * PX_PER_R : layerSize(saved, field),
  ]));
}

function userWords({ tokenSource = null, text }, override, ctx) {
  const words = wordsOf(override, tokenSource, tokenSource ? boundWords(tokenSource, ctx.env, ctx.photo.sid) : text, ctx);
  return words.bind ? words : { ...words, typed: true };
}

function userText(saved, name, ctx, override) {
  const { tokenSource: _token, text: _text, ...look } = saved;
  const words = userWords(saved, override, ctx);
  // Emptied by the user it is still there, to be typed in.
  if (!words.text && override?.text == null) return null;
  return { ...textNode(createDefaultLayer(withStoredFill(look)), textIn(words, override?.fontFamily ?? look.fontFamily, ctx.env), { ...ctx, autoColor: true }), name };
}

function userShape({ shape, ...look }, name, ctx) {
  return createShapeLayer({ ...styleOf({ type: "shape", shape, ...lookOfKind(shape, 0), ...look }, ctx), name });
}

// Its picture is the one it names. What else a node would be drawn from is no look of a layer's.
function userSticker({
  logoRef, stickerPath, naturalWidth, naturalHeight, handwriting,
  src: _src, source: _source, pixels: _pixels, tint: _tint, matte: _matte, generation: _generation, ...look
}, { name, height }, ctx, override) {
  const layer = createStickerLayer({}, look);
  if (logoRef) {
    const logo = logoOf(logoPicture(logoRef), override, ctx);
    if (!logo.image) return null;
    return { ...logoNode(layer, { ...logo, natural: naturalSize(logo.image), name: override?.source ? null : name }, ctx), height };
  }
  return {
    ...pictureNode(layer, ctx),
    ...pictureFromTemplate({ stickerPath, handwriting }),
    natural: { w: naturalWidth ?? 0, h: naturalHeight ?? 0 },
    // Cropped and rounded as the one was that it was saved from.
    ...(look.geometry && { geometry: look.geometry }),
    ...((look.geometry || look.style) && { process: EDITED_PICTURE_PROCESS }),
    name,
    height,
  };
}

// ── Nodes ────────────────────────────────────────────────────────────────────

// A layer's style as a node on the artboard has it: its sizes in R, not against
// the output's width.
function styleOf(layer, { layout }) {
  const { id: _id, type: _type, x: _x, y: _y, scale: _scale, zPosition: _z, ...style } = { ...layer, ...scaledSizes(layer, layout.size.w) };
  return style;
}

function textNode(layer, { text, bind }, ctx) {
  return createTextLayer({ ...styleOf(layer, ctx), text, bind, autoColor: ctx.autoColor });
}

function pictureNode(layer, ctx) {
  const { stickerPath: _path, naturalWidth: _w, naturalHeight: _h, sourceLabel: _label, logoRef: _ref, ...style } = styleOf(layer, ctx);
  return createImageLayer({ ...style, geometry: null });
}

function logoNode(layer, { image, natural, source, tint, name = null }, ctx) {
  return {
    ...pictureNode(layer, ctx),
    // A camera's is called by its camera, whichever that is.
    name: source.kind === "brand-logo" ? ctx.env.label?.[sidOf(source.bind, ctx)] ?? null : name,
    source,
    ...(tint ? { tint } : null),
    natural,
    src: image.src,
  };
}

function washFrom({ id: _id, type: _type, sourceLabel: _label, ...wash }, name) {
  return createShapeLayer({ ...wash, name });
}

// The photo a binding names, the instance's if none.
const sidOf = (from, { photo, layout }) => ((from ?? "driver") === "driver" ? photo.sid : layout.sids[from]);

// A template text's words: the user's, as they typed them; else of what they
// bound it to; else the template's.
function wordsOf(override, tokenSource, given, ctx) {
  if (override?.text != null) return { text: override.text, bind: null, typed: true };
  if (override?.bind) {
    const bind = { from: "driver", ...override.bind };
    return { text: boundWords(bind, ctx.env, sidOf(bind.from, ctx)), bind };
  }
  return { text: given, bind: tokenSource ? { ...tokenSource, from: "driver" } : null };
}

function textIn({ text, bind, typed }, family, env) {
  const shown = typed ? text : inFont(text, family, env);
  return { text: shown, bind: bind && { ...bind, resolved: shown } };
}

// Another of the camera's logos is in the colour the template has there, until one is chosen.
function chosenPicture(picture, override) {
  const { source, tint } = override ?? {};
  if (!source) return { ...picture, ...(tint ? { tint } : null) };
  const isCameras = source.kind === "brand-logo" && picture.source?.kind === "brand-logo";
  return { source, tint: tint ?? (isCameras ? picture.tint : undefined) };
}

function needOf(picture, ctx, style) {
  const ref = logoRefOfPicture(picture);
  return ref && logoNeed(ref, ctx.env, sidOf(picture.source.bind, ctx), style);
}

// The logo a template has in a place on this photo, or the one the user chose for
// it: { source, tint, variant, own, image }, the image null when there is none; `own`, the
// mark the template has there where the user chose one.
function logoOf(picture, override, ctx, style) {
  const chosen = chosenPicture(picture, override);
  const need = needOf(chosen, ctx, style);
  const own = override?.source ? needOf(picture, ctx, style)?.variant ?? null : null;
  return { ...chosen, variant: need?.variant ?? null, own, image: logoImage(need, ctx.env) };
}

// ── What the user changed ────────────────────────────────────────────────────

// What says which node it is; a text's words and a logo's picture, which are the
// user's already; and the shape that picture has.
const NOT_OVER = new Set(["id", "type", "element", "text", "bind", "source", "tint", "natural", "geometry"]);

// Like the node, a change is in the artboard's lengths, wherever the node goes.
// Along an axis its place does not say, the node goes on following its template.
// A wash covers the photo and goes nowhere.
function withOverride(node, override) {
  const { place, ...patch } = stripped(override);
  return {
    ...node,
    ...patch,
    ...(place && !isWash(node) ? { place: { ...node.place, ...notNull(place) } } : null),
    ...(node.type === "text" && patch.fillColor !== undefined ? { autoColor: false } : null),
  };
}

function stripped(override) {
  return Object.fromEntries(Object.entries(notNull(override)).filter(([field]) => !NOT_OVER.has(field)));
}

function notNull(fields) {
  return Object.fromEntries(Object.entries(fields ?? {}).filter(([, value]) => value != null));
}

// An artboard node attached to the instance's photo, where it is.
function onThePhoto(node, { env, layout, photo }) {
  const aspect = node.natural ? node.natural.w / node.natural.h : 1;
  const size = nodeSize(node, { measure: env.measure, aspect });
  const { x, y } = placedCentre(node, size, { x: 0, y: 0, ...layout.size });
  const [u, v] = affine.apply(photo.toS1n, [x, y]);
  const { place: _place, height: _height, width: _width, children: _children, ...others } = node;
  const rest = isShape(node) ? { ...others, width: node.width, ...(node.height !== undefined && { height: node.height }) } : others;
  return {
    ...rest,
    ...scaledNodeSizes(rest, 1 / photo.unit),
    ...(node.type === "image" ? { scale: size.w / photo.unit } : null),
    anchor: { u, v },
    occlusion: null,
  };
}
