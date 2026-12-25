// A photo's document with layers on both sides and in groups, and how it is drawn, for the
// tests of the commands that put things elsewhere in it (groupCommands, reparent,
// frameCommands' detachFrame). Only tests import this.

import { deepFreeze, validateDoc } from "../../../../../shared/editDocument.mjs";
import { drawablesOf } from "../../render/drawables";
import { planDocument } from "../../render/renderPlan";
import { createDefaultLayer, createStickerLayer } from "../../textState";
import { layOutColoured } from "../boardLayout";
import { boardOf, patchBoard, photoOf } from "../commands";
import { createCrossings } from "../crossings";
import { addPlaced, applyTemplate } from "../frameCommands";
import { resolveArtboard } from "../layout";
import { placedAt } from "../legacyLayers";
import { childrenOf, placeIn } from "../nodeTree";
import { createTransition } from "../transition";
import { CANON, builtin, openBoard } from "./boardEdit";
import { EXIF, envOf, measure } from "./todaysFrame";

export const S1 = Object.freeze({ w: 6000, h: 4000 });
// A background made from the photo is dark, for the colours there to be the app's.
export const FULL = Object.freeze({ ...envOf(EXIF["Canon R5"]), version: 1, marginLight: () => 0.1 });
const MARGINS = { top: 0.2, right: 0.2, bottom: 0.4, left: 0.2 };
const WORDMARK = { variant: "wordmark", kind: null, strict: false, color: "#141414", scope: "brand" };

/** What the commands go by, as the editor's history has it (editHistory.contextOf). */
export function contextOf(doc, blobs, { env = FULL, crossings = createCrossings() } = {}) {
  return { ...createTransition({ s1: S1, blobs, env: () => env }).contextOf(doc), env, crossings };
}

/** A photo with margins, in a template (a built-in's id) or not, and on the artboard the
 *  nodes `nodes(at)`: `at(layer, x, y)` is one with its middle at a fraction of it. */
export function opened({ template = null, fill = null, nodes = () => [], exif = EXIF["Canon R5"], s1 = S1 } = {}) {
  const { doc: bare, blobs } = openBoard({ s1, exif });
  let doc = template ? applyTemplate(bare, builtin(template), { exif }) : patchBoard(bare, { size: { ...boardOf(bare).size, pad: MARGINS } });
  if (fill) doc = patchBoard(doc, { fill });
  const { size } = resolveArtboard(doc, FULL);
  const at = (layer, x, y) => placedAt(layer, { x: size.w * x, y: size.h * y }, size, { measure, blobs });
  for (const node of nodes(at)) doc = addPlaced(doc, node);
  return { doc: sound(doc), blobs, at };
}

export const text = (id, more) => createDefaultLayer({ id, text: id, fontSize: 40, ...more });
export const cat = (more) => createStickerLayer({ stickerPath: "data:cat", naturalWidth: 900, naturalHeight: 300, sourceLabel: "Cat" }, { id: "cat", scale: 0.2, ...more });
export const camera = (more) => createStickerLayer(
  { stickerPath: CANON.src, naturalWidth: CANON.naturalWidth, naturalHeight: CANON.naturalHeight, sourceLabel: "Canon" }, { id: "cam", scale: 0.2, logoRef: WORDMARK, ...more },
);

export const nodeOf = (doc, id) => placeIn(doc, id).node;
/** What is in these, a group as [its id, what is in that]. */
export const treeOf = (nodes) => nodes.map((node) => (node.type === "group" ? [node.id, treeOf(node.children)] : node.id));
export const photoTree = (doc) => treeOf(photoOf(doc).children);
export const boardTree = (doc) => treeOf(childrenOf(doc, boardOf(doc).id)).slice(1);

/** `doc`, frozen: every document a command makes is sound and can be laid out, and none may
 *  be written in. */
export function sound(doc, env = FULL) {
  const wrong = validateDoc(doc, { forWrite: true });
  if (wrong.length) throw new Error(JSON.stringify(wrong));
  resolveArtboard(doc, env);
  return deepFreeze(doc);
}

// Without its groups: what is in each where it was, hidden with it; `through`, how much each
// is seen through by them.
function flattened(doc) {
  const through = new Map();
  const flat = (nodes, isShown, opacity) => nodes.flatMap((node) => {
    const visible = isShown && node.visible !== false;
    if (node.type === "group") return flat(node.children, visible, (opacity * node.opacity) / 100);
    through.set(node.id, opacity);
    return [{ ...node, visible, ...(node.id === boardOf(doc).driver ? { children: flat(node.children, true, 1) } : null) }];
  });
  const children = flat(boardOf(doc).children, true, 1);
  return { doc: patchBoardChildren(doc, children), through };
}
const patchBoardChildren = (doc, children) => ({ ...doc, artboards: [{ ...boardOf(doc), children }] });

/** How each layer is drawn in the file, in the order they are: [{ id, op, layer }]. What is in
 *  a group that is seen through, as much as it is with it. */
export function drawn(doc, blobs, env = FULL, s1 = S1) {
  const { doc: flat, through } = flattened(doc);
  const plan = planDocument(flat, layOutColoured(flat, env), { kind: "export" }, { sources: { s1: { ...s1, downsampled: false } }, measure, blobs });
  return drawablesOf(plan, { blobs }).map(({ id, layer }) => {
    const seen = through.get(id) ?? 1;
    return { id, layer: { ...layer, opacity: layer.opacity * seen, ...(layer.bgMode && layer.bgMode !== "none" ? { bgOpacity: layer.bgOpacity * seen } : null) } };
  });
}

/** What the two are drawn otherwise, by where in them it is: none where only the last digits
 *  are others. */
export function differences(a, b, path = "") {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a)) ? [] : [`${path}: ${a}, ${b}`];
  if (a && b && typeof a === "object" && typeof b === "object") return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((key) => differences(a[key], b[key], `${path}.${key}`));
  return (a ?? null) === (b ?? null) ? [] : [`${path}: ${a}, ${b}`];
}

/** Likewise of two documents' layers, each held against the one of its id. */
export function drawnOtherwise(before, after) {
  const byId = (layers) => Object.fromEntries(layers.map(({ id, layer }) => [id, layer]));
  return differences(byId(before), byId(after));
}
