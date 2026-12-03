// The frame's layers of an edit as an instance of the template they came from
// (docs/edit-document.md, 3.13 and 7.3). What the user did to one is an override
// of its element, what they deleted is hidden, and what is none of the template's
// is left to be nodes of its own.
//
// A layer is held against what the template makes of this photo in the document,
// not against what it made when it was put on: nothing is recorded of a frame
// that only was.

import { LAYER_SIZE_FIELDS } from "../../../../shared/editDocument.mjs";
import { affine, stableHash } from "../../../../shared/editGeometry.mjs";
import { FRAME_TEMPLATES } from "../frameTemplates";
import { isFrameLayer, isOverlayLayer, isStickerLayer } from "../layerStack";
import { readableLogoColor, readableTextColor } from "../logoPlacement";
import { componentFromBuiltin, componentFromUserTemplate } from "./components";
import { attachedFromLegacy, boardOf, centreOnBoard, isBehindSubject, legacyFromNode, placedFromLegacy } from "./legacyLayers";
import { logoPicture } from "./pictures";

/**
 * The template a frame is of: the one its layers name, or for a camera without
 * any the plain one. Null when there is none, or none that is still there.
 */
export function componentOfFrame(layers, { mockup }, userTemplates) {
  const named = layers.filter((layer) => isFrameLayer(layer) && layer.presetId && layer.presetKey);
  const ids = [...named.filter((layer) => layer.presetKey !== "scrim"), ...named].map((layer) => layer.presetId);
  if (mockup) ids.push(mockup.layout === "stack" ? "camera-screen-stack-plain" : "camera-screen-plain");
  for (const id of ids) {
    const user = userTemplates.find((tpl) => tpl.id === id);
    if (user) return componentFromUserTemplate(user);
    if (FRAME_TEMPLATES.some((tpl) => tpl.id === id)) return componentFromBuiltin({ id });
  }
  return null;
}

/**
 * @param {object[]} layers  v1, the whole array
 * @param {object} component  componentOfFrame's
 * @param {object} options
 *   instance: the instance's id
 *   layoutWith(overrides): the layout of the document with them
 *   frames: makeFrames() of the photo
 *   slack: how far off a layer may be without the user: in R, and a size in parts of it
 *   measure, blobs: as in placedFromLegacy
 * @returns {{ overrides: object, hidden: string[], own: Set<object> }} own: the template's layers
 */
export function changesOfFrame(layers, component, { instance, layoutWith, frames, slack, measure, blobs }) {
  const asNode = (layer, layout) => (isOverlayLayer(layer)
    ? attachedFromLegacy(layer, frames, { blobs })
    : placedFromLegacy(layer, frames, boardOf(layout), { measure, blobs }));
  // What the template makes of the photo, by element: a layer as the editor would
  // have it, and that as a node like those of the user's layers, on the artboard.
  const madeWith = (overrides) => {
    const layout = layoutWith(overrides);
    return new Map(layout.resolved[instance].map((node) => {
      const layer = legacyFromNode(node, frames, layout, { blobs });
      return [node.element, { node, layer, layout, asNode: asNode(layer, layout) }];
    }));
  };

  // A pasted copy of an element is a layer too many: the first is the element.
  const first = madeWith({});
  const own = new Map();
  for (const layer of layers) {
    const made = isFrameLayer(layer) && layer.presetId === component.id ? first.get(layer.presetKey) : null;
    if (made && !own.has(layer.presetKey) && mayBe(layer, made.layer)) own.set(layer.presetKey, layer);
  }

  // Each round against what the template makes with the changes of the one before:
  // another mark has its own size, bigger words another centre.
  const overrides = {};
  const round = (made, changeOf) => {
    for (const [key, layer] of own) {
      if (!made.has(key)) { // without words, or said by another logo now: no element at all
        own.delete(key);
        delete overrides[key];
        continue;
      }
      const change = changeOf(layer, made.get(key), key);
      if (Object.keys(change).length) overrides[key] = { ...overrides[key], ...change };
    }
  };
  round(first, (layer, made) => contentChange(layer, made.node));
  round(madeWith(overrides), (layer, made) => styleChange(asNode(layer, made.layout), made, slack));
  const last = madeWith(overrides);
  round(last, (layer, made, key) => {
    if (isOverlayLayer(layer)) return {};
    // Today a text's words are typed about its centre; in the document it keeps the
    // side the template has it at. With other words it is where it was put either way.
    const { text, bind } = overrides[key] ?? {};
    const at = centreOnBoard(layer, frames, boardOf(made.layout));
    const isAt = ({ node, layout }) => {
      const [x, y] = affine.apply(layout.boxes[node.id].matrix, [0.5, 0.5]);
      return Math.hypot(at.x - x, at.y - y) <= slack;
    };
    const isPut = isAt(made) || ((text != null || bind) && isAt(first.get(key)));
    return isPut ? {} : { place: asNode(layer, made.layout).place };
  });
  return { overrides, hidden: [...last.keys()].filter((key) => !own.has(key)), own: new Set(own.values()) };
}

// Whether a layer may still be the element: a text, a wash, a logo, the same
// picture. One behind the photo's subject can only be the photo's own.
function mayBe(layer, made) {
  if ((layer.type ?? "text") !== made.type || isBehindSubject(layer)) return false;
  return !isStickerLayer(layer) || (layer.logoRef ? !!made.logoRef : !made.logoRef && layer.stickerPath === made.stickerPath);
}

// ── What it says, or which logo it is ────────────────────────────────────────

function contentChange(layer, node) {
  if (node.type === "text") return wordsChange(layer, node);
  return node.type === "image" && layer.logoRef ? logoChange(logoPicture(layer.logoRef), node) : {};
}

// Words that still come from where the template has them are the photo's, whatever
// they are: a name changed in the settings since is the user's, but not here.
function wordsChange({ text, tokenSource }, { text: made, bind }) {
  if (!tokenSource) return bind || text !== made ? { text } : {};
  const { from, resolved: _resolved, ...source } = bind ?? {};
  return bind && stableHash(tokenSource) === stableHash(source) ? {} : { bind: { ...tokenSource, from: from ?? "driver" } };
}

function logoChange({ source, tint }, made) {
  if (stableHash(source) !== stableHash(made.source)) return { source, ...(tint ? { tint } : null) };
  const colors = reachable([made.tint?.color ?? null], readableLogoColor);
  if (colors.has(tint?.color ?? null)) return {};
  return tint ? { tint } : { source }; // a source of its own has no tint of the template's
}

// ── Its style ────────────────────────────────────────────────────────────────

// Which node it is, what is in it (contentChange), where it is (place).
const NOT_STYLE = new Set([
  "id", "name", "type", "place", "text", "bind", "autoColor", "source", "tint", "matte", "generation", "pixels", "natural",
]);

function styleChange(node, { node: { type, autoColor, shadowColor }, asNode: made }, slack) {
  const sizes = new Set([...(LAYER_SIZE_FIELDS[type] ?? []), "height"]);
  const same = (field, value) => {
    if (sizes.has(field)) return Math.abs(value - made[field]) <= slack * Math.max(Math.abs(value), Math.abs(made[field]));
    if (field === "fillColor") return textColors(made.fillColor, autoColor).has(value);
    if (field === "shadowColor" && type === "text") return [shadowColor, "#000000", "#ffffff"].includes(value);
    return stableHash(value) === stableHash(made[field]);
  };
  return Object.fromEntries(Object.entries(node).filter(([field, value]) => value != null && !NOT_STYLE.has(field) && !same(field, value)));
}

// The colours the app gives a text by itself: for what is behind it on the photo
// (no autoColor), and in the margin as often as that changes (adaptFrameColors).
function textColors(made, autoColor) {
  return reachable(autoColor ? [made] : [made, "#ffffff", "#141414"], readableTextColor);
}

const LIGHTS = Array.from({ length: 11 }, (_, i) => i / 10);

// Every colour `readable` (logoPlacement) makes of these, over anything, and of
// those again.
function reachable(colors, readable) {
  const all = new Set(colors);
  for (const color of all) for (const light of LIGHTS) all.add(readable(color, light) ?? color);
  return all;
}
