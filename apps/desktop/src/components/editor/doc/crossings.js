// What went from the photo to the artboard or back while the photo is open, and how: by a
// drag, or by a command (the menu's Detach, a row dragged in the layers panel, a group made
// of both). No document has any of it: an undo leaves it, another photo ends it.
//
// A drag that comes back goes back: what a drag took off the photo is the photo's again once
// it is all on it, what a command put on the artboard stays there. And what was behind the
// subject when it left is as far behind it again. All of it is of the leaves (nodeTree.js):
// a group can be undone and made again of others.

import { leavesOn } from "./nodeTree";

const SIDES = ["photo", "board"];

/**
 * @returns {{ fromPhoto, clear, depthOf, wasDragged, keptOnPhoto, note }}
 *   fromPhoto: Map, id → how deep it was (1 for in front), of what a drag took off the photo:
 *     as in createBoardLayers, and transition.writeLayers writes in it too
 *   clear(): another photo
 *   depthOf(id) → how deep it was when it last left the photo (`occlusion.z`), null for in
 *     front, undefined for what never did
 *   wasDragged(id): whether that was a drag
 *   keptOnPhoto(id): whether it was a command that last put it on the photo
 *   note(before, after, { dragged }): what the way from one document to the next was, a drag
 *     or a command. What a command has new in `after` is nothing that was there before,
 *     whatever its id; what a write of the layers puts in again is what it was
 */
export function createCrossings() {
  const fromPhoto = new Map();
  const detached = new Map(); // id → how deep, of what a command took off the photo
  const attached = new Set(); // what a command put on it

  function leaves(id, z, dragged) {
    fromPhoto.delete(id);
    detached.delete(id);
    if (dragged) fromPhoto.set(id, z ?? 1);
    else detached.set(id, z);
  }

  function forget(id) {
    fromPhoto.delete(id);
    detached.delete(id);
    attached.delete(id);
  }

  return {
    fromPhoto,
    clear() {
      fromPhoto.clear();
      detached.clear();
      attached.clear();
    },
    depthOf(id) {
      if (!fromPhoto.has(id)) return detached.get(id);
      const z = fromPhoto.get(id);
      return z < 1 ? z : null;
    },
    wasDragged: (id) => fromPhoto.has(id),
    keptOnPhoto: (id) => attached.has(id),
    note(before, after, { dragged }) {
      if (before === after) return;
      const was = new Map(SIDES.flatMap((side) => leavesOn(before, side).map((node) => [node.id, { side, node }])));
      for (const side of SIDES) {
        for (const { id } of leavesOn(after, side)) {
          const from = was.get(id);
          if (!from && !dragged) forget(id);
          if (!from || from.side === side) continue;
          if (side === "board") leaves(id, from.node.occlusion?.z ?? null, dragged);
          else if (dragged) attached.delete(id);
          else attached.add(id);
        }
      }
    },
  };
}
