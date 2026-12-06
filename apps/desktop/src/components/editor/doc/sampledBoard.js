// What of an artboard is told by its pixels, and what is drawn to read them off
// (render/sampleBase.js): the frame under its text, without the text.

import { BUILTIN_FRAME_FORMAT, walkNodes } from "../../../../shared/editDocument.mjs";
import { fillToLegacy } from "./legacy";
import { isOverPhoto } from "./resolveInstance";

/**
 * @param {object} doc
 * @param {object} layout  resolveArtboard's
 * @returns {object|null} null where nothing is told by pixels:
 *   reads: { picture, photo }: is the artboard read (for text over the photo's pixels), and the photo (wherever there is
 *     something on a background made from it)
 *   size, box, pad: the artboard's size, the photo's box and its margins, in R
 *   bg, photoStyle, mockup, washes: what is drawn of it, as composeArtboard and drawScrim take them
 */
export function sampledBoard(doc, layout) {
  const [board] = doc.artboards;
  if (!layout.photo) return null;
  const instances = [];
  let photo = null;
  let hasColored = false; // something in a margin has its colour by the background (frameColors)
  walkNodes(doc, (node) => {
    if (node.id === layout.driver) photo = node;
    if (node.visible === false) return;
    if (Object.hasOwn(layout.resolved, node.id)) instances.push(node);
    hasColored ||= !!node.place && (node.type === "text" ? node.autoColor : node.source?.kind === "brand-logo");
  });
  const partsOf = ({ id }) => layout.resolved[id];
  const hasTextOverPhoto = (instance) => {
    const { format, def } = doc.components[instance.component] ?? {};
    return format === BUILTIN_FRAME_FORMAT && isOverPhoto(def, layout.derivedFill) && partsOf(instance).some(({ type }) => type === "text");
  };
  const reads = {
    picture: instances.some(hasTextOverPhoto),
    photo: layout.derivedFill && (hasColored || instances.some((instance) => partsOf(instance).length > 0)),
  };
  if (!reads.picture && !reads.photo) return null;
  return {
    reads,
    size: layout.size,
    box: layout.photo.box,
    pad: layout.pad,
    bg: fillToLegacy(board.fill),
    photoStyle: photo.style,
    mockup: instances.map(({ id }) => layout.mockups[id]?.spec).findLast(Boolean) ?? null,
    washes: instances.flatMap(partsOf).filter(({ type, visible }) => type === "shape" && visible !== false),
  };
}
