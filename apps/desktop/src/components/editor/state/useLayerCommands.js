// What the layers panel, its menu and the keys do to layers: hidden and shown, locked, named,
// moved among their siblings, grouped, copied, pasted and deleted. Each is one step, of all the
// rows it is asked for at once.

import {
  deletable, deleteNodes, kindOf, renameNode, setLocked, setShown, stepSiblings, toggleLocked, toggleShown,
} from "../doc/layerCommands";
import { useTreeEdits } from "./useTreeEdits";

/**
 * @param {object} options
 *   editRef, layoutRef, command, contextOf, crossings, copyNodes: useEditDocument's
 *   pasteClipboard: useTextTool's
 *   setSelectedIds: the editor's
 *   settle(): what is on screen and no step yet becomes one
 *   fit(): the view fitted to what is saved (useStageView)
 *   onNewVersion(): the photo saved with what is on it as one more picture of it
 *   frame: what of the template's these can touch: { dropFrameChanges (useBoardCommands'),
 *     letGoOfFrameElements, frameCommand (useFrameCommands'), detachAll (useInstanceEdits') }
 * @returns {object}
 *   deleteRows(ids), setLayerFields(ids, fields), toggleRowsShown(ids), toggleRowsLocked(ids),
 *   renameRow(id, name), stepRows(ids, by), layerMenuAction(key, ids), each described where it
 *   is; treeEdits: useTreeEdits'
 */
export function useLayerCommands({
  editRef, layoutRef, command, contextOf, crossings, copyNodes, pasteClipboard, setSelectedIds, settle, fit, onNewVersion,
  frame: { dropFrameChanges, letGoOfFrameElements, frameCommand, detachAll },
}) {
  // Whether these rows have the template's instance among them.
  const namesFrame = (ids) => ids.some((id) => kindOf(editRef.current.doc, id) === "instance");

  // A command of the layers panel's, as one step; none where it changes nothing.
  // `frame`: it hides, shows, locks or takes away the template's instance. Then the
  // changes of the frame still waiting are dropped first, as Clear does (one would land
  // after it), and the view is fitted again where the artboard has another size (a
  // camera hidden or shown). → whether it was a step.
  function layersCommand(make, { frame = false } = {}) {
    const doc = editRef.current.doc;
    if (make(doc) === doc) return false;
    if (!frame) {
      command(make);
      return true;
    }
    dropFrameChanges();
    const before = layoutRef.current.size;
    command(make);
    const after = layoutRef.current.size;
    if (before.w !== after.w || before.h !== after.h) fit();
    return true;
  }

  // These deleted, as one step (doc/layerCommands.deleteNodes). The template's instance
  // goes the way Clear takes it: the view fitted to what is left, its elements let go of.
  function deleteNodesStep(ids) {
    const frame = namesFrame(ids);
    if (!layersCommand((doc) => deleteNodes(doc, ids), { frame }) || !frame) return;
    fit();
    letGoOfFrameElements();
  }

  // These deleted, and let go of: what is not deleted (the photo, the artboard) stays
  // selected.
  function deleteRows(ids) {
    const doc = editRef.current.doc;
    const gone = new Set(ids.filter((id) => deletable(doc, id)));
    if (!gone.size) return;
    deleteNodesStep(ids);
    setSelectedIds((prev) => {
      const kept = [...prev].filter((id) => !gone.has(id));
      return kept.length === prev.size ? prev : new Set(kept);
    });
  }

  // A row's fields: shown, locked, its name. The photo and the artboard are neither
  // hidden nor locked (layerCommands).
  function setLayerFields(ids, { visible, locked, name } = {}) {
    layersCommand((doc) => {
      let out = doc;
      if (visible !== undefined) out = setShown(out, ids, visible);
      if (locked !== undefined) out = setLocked(out, ids, locked);
      if (name !== undefined) for (const id of ids) out = renameNode(out, id, name);
      return out;
    }, { frame: namesFrame(ids) && (visible !== undefined || locked !== undefined) });
  }

  // The layers panel's toggles: hidden or shown, locked or not, all of these at once
  // (layerCommands.toggleShown, toggleLocked).
  const toggleRows = (toggle, ids) => layersCommand((doc) => toggle(doc, ids), { frame: namesFrame(ids) });
  const toggleRowsShown = (ids) => toggleRows(toggleShown, ids);
  const toggleRowsLocked = (ids) => toggleRows(toggleLocked, ids);
  const renameRow = (id, name) => layersCommand((doc) => renameNode(doc, id, name));

  // ⌘] ⌘[: one step up or down among their siblings. A row the keyboard was on keeps the
  // focus (LayersPanel).
  const stepRows = (ids, by) => layersCommand((doc) => stepSiblings(doc, ids, by));

  // Groups, what is on the photo and what is not, and a template's elements as layers.
  const treeEdits = useTreeEdits({ editRef, contextOf, crossings, layersCommand, frameCommand, detachAll, setSelectedIds });

  // An item of the layers panel's menu, on these rows (LayerMenu).
  function layerMenuAction(key, ids) {
    settle();
    if (key === "toggleVisible") toggleRowsShown(ids);
    else if (key === "toggleLock") toggleRowsLocked(ids);
    else if (key === "bringForward") stepRows(ids, 1);
    else if (key === "sendBackward") stepRows(ids, -1);
    else if (key === "group") treeEdits.group(ids);
    else if (key === "ungroup") treeEdits.ungroup(ids);
    else if (key === "attach") treeEdits.attach(ids);
    else if (key === "detach") treeEdits.detach(ids);
    else if (key === "detachFrame") treeEdits.detachFrame();
    else if (key === "newVersion") void onNewVersion();
    else if (key === "copy") copyNodes(ids);
    else if (key === "paste") pasteClipboard();
    else if (key === "delete") deleteRows(ids);
  }

  return { deleteRows, setLayerFields, toggleRowsShown, toggleRowsLocked, renameRow, stepRows, layerMenuAction, treeEdits };
}
