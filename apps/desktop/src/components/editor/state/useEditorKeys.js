// The editor's keys, bound to the window while it is open. They stand aside for a field that is
// typed in, for what is open over the editor, and for a button the keyboard is on. Escape is
// the layer's (ui/layers.js).

import { useEffect, useEffectEvent, useState } from "react";
import { matchShortcut } from "../../../shortcuts/store";
import { keyPressesControl, ownsKeys } from "../../../ui/layers";
import { enterAction, shouldIgnoreKey } from "../keys";

// The layers panel's keys (shared/shortcuts.mjs), as the items of its menu they are.
const LAYER_SHORTCUTS = {
  "editor.bringForward": "bringForward",
  "editor.sendBackward": "sendBackward",
  "editor.toggleVisible": "toggleVisible",
  "editor.toggleLock": "toggleLock",
  "editor.group": "group",
  "editor.ungroup": "ungroup",
};
// Those a key held down does once: a group in a group for each repeat is not what it is held for.
const ONCE_A_PRESS = new Set(["group", "ungroup"]);
// Which way each arrow nudges what is selected (fixed.nudge), in screen pixels.
const NUDGES = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
// A slider has the arrows of its own.
const SLIDER = 'input[type="range"], [role="slider"]';

/**
 * @param {object} options
 *   open; layer: the editor's (ui/layers.useLayer); rootRef: its element
 *   mode: useRightCard's
 *   onUndo(), onRedo()
 *   saves: useEditorSave's { handleSave, handleSaveAs, offersOverwrite }
 *   onExportPanels(): Split's Export, or null while there is none to make
 *   layers: { selectedIds, isLocked, onAction(key, ids): the layers menu's, onCopy() }
 *   stage: { isMovable: the layers are on it, moved: what the arrows move of them
 *     (stageSelection.movedOf), rect: the output on screen, gestures: useLayerGestures' }
 *   onDone(): the mode is left
 * @returns {boolean} whether Space is held: a drag moves the view
 */
export function useEditorKeys({ open, layer, rootRef, mode, onUndo, onRedo, saves, onExportPanels, layers, stage, onDone }) {
  const [spacePressed, setSpacePressed] = useState(false);

  // Shortcut handlers are effect events: they read whatever state is current
  // when a key arrives, while the listener itself is bound once per open.
  const onEditorKeyDown = useEffectEvent((event) => {
    if (event.defaultPrevented) return;
    if (!ownsKeys(layer)) return;
    if (shouldIgnoreKey(event)) return;
    // Space or Return on a button the keyboard focused presses that button:
    // not Done, and no hand tool. Only a button in the editor: focus left
    // behind it on the page is not where the user is.
    if (keyPressesControl(event, rootRef.current)) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
      event.preventDefault();
      if (event.shiftKey) onRedo();
      else onUndo();
      return;
    }
    // Export in Split is of the panels. Save and Save As always act on the full edit.
    const shortcut = matchShortcut(event, ["editor", "global"])?.id;
    if (shortcut === "app.export") {
      event.preventDefault();
      if (event.repeat) return;
      if (mode === "split") onExportPanels?.();
      else void saves.handleSaveAs();
      return;
    }
    if (shortcut === "editor.save" || (shortcut === "editor.saveAs" && saves.offersOverwrite)) {
      event.preventDefault();
      void (shortcut === "editor.save" ? saves.handleSave : saves.handleSaveAs)();
      return;
    }
    // What is selected, in the layers panel or on the canvas, wherever the layers are not
    // locked (docs/edit-document.md 8.11).
    const { selectedIds, isLocked, onAction, onCopy } = layers;
    if (LAYER_SHORTCUTS[shortcut]) {
      // Not the page's either (⌘[ is Back in a browser).
      event.preventDefault();
      const key = LAYER_SHORTCUTS[shortcut];
      if (event.repeat && ONCE_A_PRESS.has(key)) return;
      if (!isLocked && selectedIds.size > 0) onAction(key, [...selectedIds]);
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "c" && !isLocked && selectedIds.size > 0) {
      event.preventDefault();
      onCopy();
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "v" && !isLocked) {
      event.preventDefault();
      onAction("paste");
      return;
    }
    if ((event.key === "Delete" || event.key === "Backspace") && !isLocked && selectedIds.size > 0) {
      event.preventDefault();
      onAction("delete", [...selectedIds]);
      return;
    }
    // What is selected moves a screen pixel, ten with Shift, as a drag of it would, where the
    // canvas drags it (8.11). A row the keyboard walks has had its arrows already
    // (layers/treeKeys.js).
    const nudge = NUDGES[event.key];
    if (nudge && stage.isMovable && !event.metaKey && !event.ctrlKey && !event.altKey && !event.target?.closest?.(SLIDER)) {
      const { moved: { ids, leaves }, rect } = stage;
      if (!leaves.length || !rect) return;
      event.preventDefault();
      const by = event.shiftKey ? 10 : 1;
      stage.gestures.nudge(ids, { dx: (nudge[0] * by) / rect.width, dy: (nudge[1] * by) / rect.height });
      return;
    }
    if (event.key === "Enter" && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
      // Whatever the panel: a control the pointer left focused is not pressed.
      event.preventDefault();
      const action = enterAction(mode, event);
      if (action === "done") onDone();
      else if (action === "export") onExportPanels?.();
    }
    if (event.key === " ") {
      setSpacePressed(true);
    }
  });
  const onEditorKeyUp = useEffectEvent((event) => {
    // An arrow let go of: what it nudged is a step, wherever the focus went meanwhile.
    if (NUDGES[event.key]) stage.gestures.endNudge();
    if (shouldIgnoreKey(event)) return;
    if (event.key === " ") {
      setSpacePressed(false);
    }
  });
  const onReleaseArrows = useEffectEvent(() => stage.gestures.endNudge());
  useEffect(() => {
    if (!open) return undefined;
    const handleKeyDown = (event) => onEditorKeyDown(event);
    const handleKeyUp = (event) => onEditorKeyUp(event);
    // Let go of in another window, or after the editor closed, Space says nothing:
    // it would go on moving the view, and keep the pointer from the cut-out's box.
    const releaseSpace = () => setSpacePressed(false);
    // An arrow let go of in another window: the nudge it did is a step.
    const releaseKeys = () => {
      releaseSpace();
      onReleaseArrows();
    };
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", releaseKeys);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", releaseKeys);
      releaseSpace();
    };
  }, [open]);

  return spacePressed;
}
