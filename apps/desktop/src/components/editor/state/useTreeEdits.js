// What the layers panel's menu, a row dragged there and the keys do to where things are in the
// document (docs/edit-document.md, 3.8 and 8.13): in a group or out of it, on the photo or off
// it, and all of a template as layers of the user's own. Each is one step, says what it took
// from one side to the other (doc/crossings.js), and selects what it made.

import { boardOf } from "../doc/commands";
import { freed, groupNodes, ungroupNodes } from "../doc/groupCommands";
import { layerActionsOf } from "../doc/layerActions";
import { placeIn } from "../doc/nodeTree";
import { attachToImage, detachFromImage, reparent } from "../doc/reparent";
import { waitsForEnv } from "../doc/sides";
import { newGroupId } from "../textState";

/**
 * @param {object} edit
 *   editRef, contextOf, crossings: useEditDocument's
 *   layersCommand(make): a command as one step, none where it changes nothing → whether it was
 *   frameCommand(made, command): one that waits for what `made(doc)` is laid out with
 *     (EditorOverlay's, on useLayoutEnv.prepare), command(exif, env)
 *   detachAll: useInstanceEdits'
 *   setSelectedIds: the editor's
 * @returns {{ actionsOf, allows, group, ungroup, attach, detach, move, detachFrame }}
 *   actionsOf(ids): why each of them can't be done, null where it can (layerActionsOf)
 *   allows(ids, to): whether `move` would take these there
 *   group(ids), ungroup(ids), attach(ids), detach(ids), move(ids, { parentId, above }),
 *     detachFrame() → whether it was done, or is once what it waits for has come
 */
export function useTreeEdits({ editRef, contextOf, crossings, layersCommand, frameCommand, detachAll, setSelectedIds }) {
  const live = () => editRef.current.doc;

  // `make(doc, ctx)` as one step. `selects(before, after)`: the ids selected then, none given
  // where what was selected stays.
  function step(make, { selects = null, env = null } = {}) {
    const before = live();
    const made = layersCommand((doc) => make(doc, env ? { ...contextOf(doc), env } : contextOf(doc)));
    if (!made) return false;
    const after = live();
    crossings.note(before, after, { dragged: false });
    if (selects) setSelectedIds(new Set(selects(before, after)));
    return true;
  }

  // `make` puts these on the artboard: where that needs more of the env than there is
  // (waitsForEnv), once it has come.
  function toBoard(ids, make) {
    const doc = live();
    const ctx = contextOf(doc);
    if (!waitsForEnv(doc, ids, ctx)) return step(make);
    if (make(doc, ctx) === doc) return false;
    void frameCommand((now) => now, (_exif, env) => step(make, { env }));
    return true;
  }

  return {
    actionsOf(ids) {
      const doc = live();
      return layerActionsOf(doc, ids, contextOf(doc));
    },
    allows(ids, to) {
      const doc = live();
      return reparent(doc, ids, to, contextOf(doc)) !== doc;
    },
    group(ids) {
      const id = newGroupId(); // one, however often it is made
      return step((doc, ctx) => groupNodes(doc, ids, ctx, { id }), { selects: () => [id] });
    },
    ungroup: (ids) => step((doc) => ungroupNodes(doc, ids), { selects: (before, after) => freed(before, after, ids) }),
    attach: (ids) => step((doc, ctx) => attachToImage(doc, ids, ctx)),
    detach: (ids) => toBoard(ids, (doc, ctx) => detachFromImage(doc, ids, ctx)),
    move(ids, to) {
      const make = (doc, ctx) => reparent(doc, ids, to, ctx);
      const onBoard = to.parentId !== boardOf(live()).driver && placeIn(live(), to.parentId)?.side === "board";
      return onBoard ? toBoard(ids, make) : step(make);
    },
    detachFrame() {
      const all = detachAll();
      if (!all) return false;
      void frameCommand(all.made, (exif, env) => {
        const before = live();
        all.command(exif, env); // which selects what it made
        crossings.note(before, live(), { dragged: false });
      });
      return true;
    },
  };
}
