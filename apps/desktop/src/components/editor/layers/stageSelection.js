// What the stage does with what is selected (TextCanvas): what goes when it is dragged, scaled
// or turned there, or moved by the arrow keys, what has handles, and what is only outlined. The
// layers panel can select anything: the photo, the artboard, a template's instance and what is
// hidden or locked among it, none of which the stage moves. A group is where its layers are.
//
// `onStage`: the ids of the layers the stage has a box of, texts and pictures that are shown.

import { boardOf } from "../doc/commands";
import { isLockedIn, isShownIn, leafIdsOf, placeIn, topmost } from "../doc/nodeTree";
import { targetOf } from "./picking";

const isGroup = (doc, id) => placeIn(doc, id)?.node.type === "group";
const boxedOf = (doc, ids, onStage) => leafIdsOf(doc, ids).filter((id) => onStage.has(id));

/**
 * What of these the stage moves. → { ids, leaves, isOne }
 *   ids: the topmost of them, but for what is hidden or locked, by itself or by what it is in.
 *     A group goes with all that is in it, what is hidden or locked too, or that would be left
 *     behind
 *   leaves: the layers of those that have a box on the stage
 *   isOne: whether that is a layer by itself. Several, or a group, go by the one box about them
 */
export function movedOf(doc, ids, onStage) {
  const own = topmost(doc, ids).filter((id) => (onStage.has(id) || (isGroup(doc, id) && isShownIn(doc, id))) && !isLockedIn(doc, id));
  return { ids: own, leaves: boxedOf(doc, own, onStage), isOne: own.length === 1 && onStage.has(own[0]) };
}

/**
 * How the stage shows what is selected. → { moved, hasHandles, outlined }
 *   moved: movedOf it
 *   hasHandles: whether that can be scaled and turned: not together with the photo or the
 *     artboard, which would stay as they are
 *   outlined: of several, each layer that has no handles of its own
 */
export function stageSelectionOf(doc, selected, onStage) {
  const moved = movedOf(doc, selected, onStage);
  const { id, driver } = boardOf(doc);
  const hasHandles = moved.leaves.length > 0 && !selected.has(id) && !selected.has(driver);
  const [own] = hasHandles && moved.isOne ? moved.leaves : [];
  return { moved, hasHandles, outlined: selected.size > 1 ? boxedOf(doc, selected, onStage).filter((leaf) => leaf !== own) : [] };
}

/**
 * The layers outlined for the pointer's being over something: a row's own, a group's all; on the
 * stage what a press there would choose. None of what is selected.
 * @param {{ id: string, onStage: boolean } | null} hover  a row's id, or a layer's on the stage
 */
export function hoveredOf(doc, selected, hover, onStage) {
  if (!hover) return [];
  const id = hover.onStage ? targetOf(doc, selected, hover.id) : hover.id;
  return selected.has(id) ? [] : boxedOf(doc, [id], onStage);
}
