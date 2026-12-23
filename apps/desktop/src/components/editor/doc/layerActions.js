// What can be done with what is selected in the layers panel, and why not: asked by its menu,
// by the keys and by the commands themselves, so that what is offered is what is done.

import { frameOf, whyFrameStays } from "./frameCommands";
import { groupsOf, whyNotGrouped } from "./groupCommands";
import { whyNotAcross } from "./reparent";

/**
 * @param {object} doc
 * @param {string[]} ids  what is selected
 * @param {object} ctx  sides.js's, of this document
 * @returns {{ group, ungroup, attach, detach, detachFrame }}  null of each that can be done, else why not:
 *   groupNodes: canConvert's reasons, and "deep", too many groups one in another
 *   ungroupNodes: "noGroup", none of them is one
 *   attachToImage, detachFromImage: canConvert's; "there" where all of them are on that side
 *   detachFrame: whyFrameStays'; "none" where the template's instance is not among them
 */
export function layerActionsOf(doc, ids, ctx) {
  return {
    group: whyNotGrouped(doc, ids, ctx),
    ungroup: groupsOf(doc, ids).length ? null : "noGroup",
    attach: whyNotAcross(doc, ids, "photo", ctx),
    detach: whyNotAcross(doc, ids, "board", ctx),
    detachFrame: ids.includes(frameOf(doc)?.id) ? whyFrameStays(doc, ctx.layout) : "none",
  };
}
