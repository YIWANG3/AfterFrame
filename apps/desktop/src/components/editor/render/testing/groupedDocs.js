// The corpus's documents (saveCorpus.js) with more of the user's on them, and what is on them
// put in groups: what a group is drawn as is held against the same document without it.
// Only tests import this.

import { createGroup, createImageLayer, createTextLayer } from "../../../../../shared/editDocument.mjs";
import { boardOf, photoOf, setBoardChildren } from "../../doc/commands";
import { gathered } from "../../doc/nodeTree";
import { STICKERS } from "./saveCorpus";

const text = (id, more) => createTextLayer({
  id, text: id, fontFamily: "Inter", fontWeight: 700, fillColor: "#ffcc00", align: "center",
  strokeWidth: 0, shadowX: 0, shadowY: 0, shadowBlur: 0, glowBlur: 0, ...more,
});
const cat = { source: { kind: "file", path: STICKERS.cat.path }, natural: { w: STICKERS.cat.w, h: STICKERS.cat.h } };

/** `doc` with a text, a sticker over it and another text on the photo, and two texts in the
 *  middle of the artboard: `p1`, `p2`, `p3`, `b1` and `b2`, over all there is. */
export function crowded(doc) {
  const attached = [
    text("p1", { anchor: { u: 0.45, v: 0.5 }, occlusion: null, fontSize: 110 }),
    createImageLayer({ id: "p2", ...cat, anchor: { u: 0.5, v: 0.52 }, occlusion: null, scale: 0.2, rotation: 9 }),
    text("p3", { anchor: { u: 0.55, v: 0.48 }, occlusion: null, fontSize: 60, opacity: 70 }),
  ];
  const place = (d) => ({ h: { edge: "center", d }, v: { edge: "center", d }, of: "parent" });
  const placed = [text("b1", { place: place(0), fontSize: 80 }), text("b2", { place: place(0.03), fontSize: 80, rotation: 20 })];
  const photo = photoOf(doc);
  const children = boardOf(doc).children.map((node) => (node === photo ? { ...photo, children: [...photo.children, ...attached] } : node));
  return setBoardChildren(doc, [...children, ...placed]);
}

/** What is on the photo of `crowded`'s in one group ("on-photo") with the last two in another
 *  in it ("inner"), and `b1` and `b2` in one of the artboard's ("on-board"), each this
 *  opaque. */
export function inGroups(doc, { onPhoto = 100, inner = 100, onBoard = 100 } = {}) {
  const inInner = gathered(doc, ["p2", "p3"], createGroup({ id: "inner", opacity: inner }));
  const inBoth = gathered(inInner, photoOf(inInner).children.map(({ id }) => id), createGroup({ id: "on-photo", opacity: onPhoto }));
  return gathered(inBoth, ["b1", "b2"], createGroup({ id: "on-board", opacity: onBoard }));
}
