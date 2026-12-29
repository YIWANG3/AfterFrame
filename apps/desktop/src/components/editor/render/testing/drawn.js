// Drawn nodes (render/drawables.js) for a test, without a document or a plan: each as a new one
// of its kind is drawn in the middle of its target, and what is given of it. And the way to one
// from a layer as it was before the nodes, for what holds the two against each other.

import { normalizeScrim } from "../canvasHelpers";
import { PICTURE_LOOK, TEXT_LOOK } from "../../textState";
import { lookOfKind } from "../../shapes";
import { DRAWN_FIELDS } from "../drawables";

const { preset: _preset, ...TEXT } = TEXT_LOOK; // a style's name draws nothing

export const drawnText = (fields) => ({ id: "text", type: "text", text: "New Text", x: 0.5, y: 0.5, ...TEXT, ...fields });

export const drawnPicture = (fields) => ({
  id: "picture", type: "image", src: "/s.png", natural: { w: 64, h: 48 }, x: 0.5, y: 0.5, ...PICTURE_LOOK, ...fields,
});

export const drawnShape = ({ shape = "rect", width = 400, ...fields } = {}) => ({
  id: "shape", type: "shape", shape, x: 0.5, y: 0.5, ...lookOfKind(shape, width), ...fields,
});

/** Over the whole target where it is given no `rect`. */
export const drawnWash = ({ id = "wash", rect = { x: 0, y: 0, width: 1, height: 1 }, ...look } = {}) => ({
  id, type: "shape", rect, ...normalizeScrim(look),
});

const TYPES = { text: "text", sticker: "image", overlay: "shape" };

/** A layer's fields that are drawn, by a drawn node's names: one in front of the subject has no
 *  `z`, which a layer says so by a 1. */
export function drawnOfLayer({ stickerPath, naturalWidth, naturalHeight, zPosition, overlayRect, ...layer }) {
  const named = {
    ...layer, type: TYPES[layer.type], src: stickerPath, natural: { w: naturalWidth ?? 0, h: naturalHeight ?? 0 }, rect: overlayRect,
    z: zPosition < 1 ? zPosition : undefined,
  };
  return Object.fromEntries(DRAWN_FIELDS[layer.type === "overlay" ? "wash" : named.type].filter((field) => named[field] !== undefined).map((field) => [field, named[field]]));
}
