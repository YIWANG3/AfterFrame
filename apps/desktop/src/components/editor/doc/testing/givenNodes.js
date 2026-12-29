// What a spec puts on the photo and on the artboard (the back door's putLayers), as a command
// on the document. Of the app only the back door has this, which is in no user's window.
//
// A node is the document's own, less what its constructor fills in (createTextLayer …). Two
// things of it a spec cannot make: `src`, its picture by a path or a data: URL, and `at`, where
// its middle is in fractions of the artboard, for its pins. And `occlusion` may be how deep it
// is alone, 0 to 1, as setOcclusion has it.
//
// What the document would keep without a word, and nothing would draw, throws: a field of the
// v1 layers, a size of the other side, a layer as getState reads one.

import { createImageLayer, createShapeLayer, createTextLayer, isSoundId, isShape, isWash, validateDoc, valueEquals } from "../../../../../shared/editDocument.mjs";
import { FRAME_ID } from "../../../../../shared/editRecipe.mjs";
import { nodeSize, pinsAt } from "../boxes";
import { DEPTH_MASK_ID, addAttached, featherOf, patchFeather, photoOf, removeNode } from "../commands";
import { addPlaced } from "../frameCommands";
import { childrenOf, placeIn, withChildren, withoutEmptyGroups } from "../nodeTree";
import { pictureRef } from "../pictures";
import { seenLeaves } from "../seenNodes";
import { aspectOf } from "../sides";

const MADE_BY = { text: createTextLayer, image: createImageLayer, shape: createShapeLayer };

const OF_V1 = [
  "x", "y", "zPosition", "stickerPath", "naturalWidth", "naturalHeight", "sourceLabel", "tokenSource",
  "fromPreset", "presetId", "presetKey", "logoRef", "handwriting",
];
const OF_A_LEAF = ["kind", "element", "template", "picture", "box"];
// How large a picture is: against the photo's width on it, in R on the artboard.
const SIZE_ON = { photo: "scale", board: "height" };
const NOT_ON = { photo: ["width", "height", "at", "place"], board: ["width", "scale", "anchor"] };

// Which side a node a spec gives is for: "photo" or "board". Throws where it is not a node.
function sideOf(node) {
  const { id, type } = node ?? {};
  const wrong = (why) => new RangeError(`putLayers: ${JSON.stringify(id ?? node)} ${why}`);
  if (!isSoundId(id)) throw wrong("has no id");
  if (!Object.hasOwn(MADE_BY, type)) throw wrong(`is of type ${JSON.stringify(type)}, not ${Object.keys(MADE_BY).join(", ")}`);
  const fieldOf = (fields) => fields.find((field) => node[field] !== undefined);
  const v1 = fieldOf(OF_V1);
  if (v1) throw wrong(`has ${v1}, which is a v1 layer's`);
  const read = fieldOf(OF_A_LEAF);
  if (read) throw wrong(`has ${read}: it is a layer as getState reads it, and a node is the document's (getDocument)`);

  const side = isWash(node) || node.anchor !== undefined ? "photo" : fieldOf(["at", "place"]) && "board";
  if (!side) throw wrong("is nowhere: it has an anchor on the photo, or at or place on the artboard");
  // A shape's width and height are its sizes on either side.
  const other = fieldOf(NOT_ON[side].filter((field) => !(isShape(node) && ["width", "height"].includes(field))));
  if (other) throw wrong(`has ${other}, which nothing on the ${side === "photo" ? "photo" : "artboard"} has`);
  if (side === "board" && node.at !== undefined && node.place !== undefined) throw wrong("has both at and place");
  if (side === "board" && node.occlusion != null) throw wrong("has an occlusion, and only what is on the photo is behind its subject");
  if (typeof node.occlusion === "number" && !(node.occlusion >= 0 && node.occlusion <= 1)) throw wrong(`has an occlusion of ${node.occlusion}, not from 0 to 1`);
  if (type === "image" && !node.src && !node.source) throw wrong("has no picture: it has a src, or a source");
  if (isShape(node) && !(node.width > 0)) throw wrong("has no width");
  if (type === "image") for (const field of [SIZE_ON[side], "natural"]) if (node[field] === undefined) throw wrong(`has no ${field}`);
  return side;
}

/** A node with its picture in it, for its `src`: that is what it is made of, or beside a
 *  `source` (a logo's, handwriting's) what is drawn. */
export function pictured({ src, ...node }, blobs) {
  if (src === undefined) return node;
  const drawn = pictureRef(src, blobs);
  return node.source ? { ...node, pixels: drawn } : { ...node, source: drawn };
}

function deep({ occlusion, ...node }) {
  if (occlusion === undefined) return node;
  const given = typeof occlusion !== "number" ? occlusion : occlusion < 1 ? { mask: DEPTH_MASK_ID, invert: false, z: occlusion } : null;
  // A wash in front of the subject says nothing of it.
  return isWash(node) && !given ? node : { ...node, occlusion: given };
}

// A text on the artboard goes by what is behind it, as one the user puts there does, unless it
// says otherwise.
function madeOf(given, side, { layout, measure, pictureSize, blobs }) {
  const { at, ...node } = pictured(given, blobs);
  const make = MADE_BY[node.type];
  if (side === "photo") return make(deep(node));
  const made = make({ ...node, ...(node.type === "text" ? { autoColor: node.autoColor ?? true } : null) });
  if (!at) return made;
  const { w, h } = layout.size;
  const size = nodeSize(made, { measure, aspect: aspectOf(made, { pictureSize }) });
  return { ...made, place: pinsAt({ x: at[0] * w, y: at[1] * h }, size, made.rotation, { x: 0, y: 0, w, h }) };
}

// The node in place of the one of its id where that is on its side, in a group there too; or
// taken from the other side, over what this one has.
function put(doc, node, side) {
  const there = placeIn(doc, node.id);
  if (there?.side === side) {
    if (valueEquals(there.node, node)) return doc;
    return withChildren(doc, there.parent.id, there.parent.children.map((other) => (other.id === node.id ? node : other)));
  }
  const out = there ? removeNode(doc, node.id) : doc;
  return side === "photo" ? addAttached(out, { layerId: photoOf(out).id, node }) : addPlaced(out, node);
}

// The children of the photo or the artboard in the order of `ids`, each of the others (a
// group, a hidden one, the photo, the template) over what it was over in `before`.
function ordered(doc, parentId, ids, before) {
  const byId = new Map(childrenOf(doc, parentId).map((node) => [node.id, node]));
  const others = [...byId.keys()].filter((id) => !ids.includes(id));
  const order = putBack(ids.filter((id) => byId.has(id)), others, childrenOf(before, parentId).map(({ id }) => id));
  return withChildren(doc, parentId, order.map((id) => byId.get(id)));
}

// The ids of `order`, with each of `again` above what it was above in `before` (or at the
// bottom).
function putBack(order, again, before) {
  let out = order.filter((id) => !again.includes(id));
  for (const id of again) {
    const below = before.slice(0, before.indexOf(id)).reverse().find((other) => out.includes(other));
    const at = out.indexOf(below) + 1;
    out = [...out.slice(0, at), id, ...out.slice(at)];
  }
  return out;
}

/**
 * The document in which what the user has shown on the photo and on the artboard is `nodes`,
 * on each side in the order given. One that is there is this one now, where it is among the
 * others with `add`, and in the group it is in; on the other side it is taken from there. What
 * is hidden, and a template's elements, stay as they are, and nothing takes their ids.
 * @param {object[]} nodes
 * @param {object} ctx  boardLayout.js contextOf's: `doc` laid out, and the ways to measure
 *   add: what else is there stays, under what is new
 */
export function putNodes(doc, nodes, { add = false, ...ctx }) {
  const given = nodes.map((node) => ({ side: sideOf(node), node }));
  const ids = given.map(({ node }) => node.id);
  const shown = seenLeaves(doc, ctx.layout).filter(({ element }) => !element).map(({ id }) => id);
  const isTaken = (id) => id === FRAME_ID || id.startsWith(`${FRAME_ID}/`) || (placeIn(doc, id) && !shown.includes(id));
  for (const [i, id] of ids.entries()) {
    if (ids.indexOf(id) !== i) throw new RangeError(`putLayers: ${id} is given twice`);
    if (isTaken(id)) throw new RangeError(`putLayers: ${id} is the id of something else there, or of what is hidden`);
  }

  let out = add ? doc : shown.filter((id) => !ids.includes(id)).reduce(removeNode, doc);
  for (const { node, side } of given) out = put(out, madeOf(node, side, ctx), side);
  out = withoutEmptyGroups(out, doc);
  if (!add) for (const parentId of [photoOf(doc).id, doc.artboards[0].id]) out = ordered(out, parentId, ids, doc);
  out = patchFeather(out, featherOf(out));

  const problems = out === doc ? [] : validateDoc(out);
  if (problems.length) throw new RangeError(`putLayers: ${JSON.stringify(problems)}`);
  return out;
}
