// A camera's logo in the frame drawn as another of that camera's (the frame's panel): where it
// is and in the colour it has, and as large as that mark is beside the one before it.

import { boxOf, rowAround, setFields } from "./fieldCommands";
import { frameOf, restoreFields } from "./frameCommands";
import { placeIn } from "./nodeTree";
import { logoPicture, logoRefOfPicture } from "./pictures";
import { seenNode } from "./seenNodes";
import { markHeight } from "../render/frameLogos";

const MOST_OF_BAR = 0.8; // of a bar's height, as for one that is put in (logoPlacement.js)

/**
 * @param {object} options
 *   ref: the logoRef of that mark; image: it, drawn, for its shape
 *   contextOf(doc), head: as a command has them
 *   markOf(ref): which mark a logoRef is on this photo, { id, mine, variant } (useFrameTool.cameraMarkOf)
 * @returns {object} the document. The mark a template has there is the template's own again
 */
export function cameraLogoAs(doc, id, ref, { contextOf, head = null, image, markOf }) {
  const markSeen = (of) => {
    const seen = seenNode(of, id, contextOf(of).layout);
    return seen && markOf(logoRefOfPicture(seen));
  };
  const [was, next] = [markSeen(doc), markOf(ref)];
  const growth = was && next ? markHeight(next.variant) / markHeight(was.variant) : 1;
  const { node } = placeIn(doc, id) ?? {};
  const ctx = contextOf(doc);
  if (node) {
    const height = ctx.layout.logos[id]?.height ?? node.height;
    const row = rowAround(boxOf(id, ctx.layout).middle, ctx.layout);
    const most = Math.max(height, MOST_OF_BAR * (row.bottom - row.top));
    return setFields(doc, id, {
      ...logoPicture(ref), tint: node.tint, natural: { w: image.naturalWidth, h: image.naturalHeight }, height: Math.min(most, height * growth),
    }, { ctx, head, keepsEdge: true });
  }

  const frame = frameOf(doc);
  const key = id.slice(frame.id.length + 1);
  const override = Object.hasOwn(frame.overrides, key) ? frame.overrides[key] : null;
  const sized = override?.height != null ? { height: override.height * growth } : null;
  const plain = restoreFields(doc, key, ["source", "pixels", "natural"]);
  const isTemplates = isSame(markSeen(plain), next);
  if (isTemplates) return sized ? setFields(plain, id, sized, { ctx: contextOf(plain), head, keepsEdge: true }) : plain;
  // Its colour is the template's until one is chosen for it (resolveInstance).
  return setFields(doc, id, { ...logoPicture(ref), tint: override?.tint, ...sized }, { ctx, head, keepsEdge: true });
}

const isSame = (a, b) => !!a && !!b && a.id === b.id && a.mine === b.mine;
