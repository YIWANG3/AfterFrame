// The layers panel's menu on a row (docs/edit-document.md 8.2): what can be done to it, and
// to what is selected with it, each with the key that does the same. A popover: while it is
// open the editor's keys stand aside, and Escape closes it and nothing under it.

import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  BringToFront, Copy, Eye, EyeOff, FilePlus2, Group, ImageMinus, ImagePlus, Lock, LockOpen, Pencil, SendToBack, Trash2, Ungroup, Unlink,
} from "lucide-react";
import { ClipboardPaste } from "../../../ui/washedIcons";
import { Z } from "../../../ui/zIndex";
import useDismiss from "../../../ui/useDismiss";
import { formatKeys, shortcutLabel, shortcutPlatform, useShortcuts } from "../../../shortcuts/store";
import { reasonLabel } from "./layerLabels";

// Delete is ⌫ on a Mac, Del elsewhere (shared/shortcuts.mjs fixed.deleteLayer has both).
const deleteKeys = () => formatKeys(shortcutPlatform() === "darwin" ? "Backspace" : "Delete");

/**
 * The items, in their groups, as they are for these rows.
 * @param {object} state
 *   hides, locks: what Show or Hide, Lock or Unlock does (layerCommands.hidesOf, locksOf):
 *     true hides or locks, false shows or unlocks, null: nothing to do it to
 *   can: { rename, forward, backward, copy, paste, delete }
 *   actions: group, ungroup, attach or detach, and detachFrame of a template's instance: those
 *     there are items for, each null where it can be done, else why not
 *   newVersion: { disabled, reason, busy } of the photo saved as a new version (its reason in
 *     words), or null: no item for it
 * → [[{ key, icon, label, keys, enabled, title }]], title: why it can't be chosen
 */
export function menuItems({ hides = null, locks = null, can = {}, actions, newVersion = null }, t) {
  const item = (key, icon, label, keys, enabled) => ({ key, icon, label: t(`layers.menu.${label}`), keys, enabled: !!enabled });
  const action = (key, icon, keys = "") => (key in actions
    ? [{ ...item(key, icon, key, keys, actions[key] === null), title: reasonLabel(actions[key], t) }]
    : []);
  return [
    [item("rename", Pencil, "rename", "", can.rename)],
    [
      item("toggleVisible", hides === false ? Eye : EyeOff, hides === false ? "show" : "hide", shortcutLabel("editor.toggleVisible"), hides !== null),
      item("toggleLock", locks === false ? LockOpen : Lock, locks === false ? "unlock" : "lock", shortcutLabel("editor.toggleLock"), locks !== null),
    ],
    [
      item("bringForward", BringToFront, "bringForward", shortcutLabel("editor.bringForward"), can.forward),
      item("sendBackward", SendToBack, "sendBackward", shortcutLabel("editor.sendBackward"), can.backward),
    ],
    [...action("group", Group, shortcutLabel("editor.group")), ...action("ungroup", Ungroup, shortcutLabel("editor.ungroup"))],
    [...action("attach", ImagePlus), ...action("detach", ImageMinus), ...action("detachFrame", Unlink)],
    ...(newVersion ? [[
      { ...item("newVersion", FilePlus2, "newVersion", "", !newVersion.disabled && !newVersion.busy), title: newVersion.reason ?? undefined },
    ]] : []),
    [
      item("copy", Copy, "copy", formatKeys("Mod+KeyC"), can.copy),
      item("paste", ClipboardPaste, "paste", formatKeys("Mod+KeyV"), can.paste),
    ],
    [item("delete", Trash2, "delete", deleteKeys(), can.delete)],
  ];
}

/**
 * @param {object} props
 *   x, y: where it was asked for, in the window
 *   state: menuItems'; onAction(key): an item chosen (the menu is closed first)
 */
export default function LayerMenu({ x, y, state, t, onAction, onClose }) {
  useShortcuts(); // keys changed in Settings show at once
  const ref = useRef(null);
  useDismiss(ref, onClose);
  // Kept inside the window, measured before it is painted.
  const [at, setAt] = useState({ x, y });
  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    setAt({
      x: x + box.width > window.innerWidth - 8 ? Math.max(8, x - box.width) : x,
      y: y + box.height > window.innerHeight - 8 ? Math.max(8, y - box.height) : y,
    });
  }, [x, y]);

  const groups = menuItems(state, t);
  return createPortal(
    <div
      ref={ref}
      role="menu"
      data-testid="layer-menu"
      className="fixed min-w-[200px] rounded-md border border-border/60 bg-chrome p-1 shadow-menu"
      style={{ left: at.x, top: at.y, zIndex: Z.popover }}
    >
      {groups.map((group, i) => (
        <div key={group[0].key} className={i ? "mt-1 border-t border-border/40 pt-1" : undefined}>
          {group.map(({ key, icon: Icon, label, keys, enabled, title }) => (
            <button
              key={key}
              type="button"
              role="menuitem"
              data-menu-item={key}
              disabled={!enabled}
              title={title}
              className={[
                "flex w-full items-center justify-between rounded-md px-3 py-1.5 text-left text-[12px]",
                enabled ? "cursor-pointer text-muted hover:bg-hover hover:text-text" : "cursor-default text-muted2/60",
              ].join(" ")}
              onClick={() => {
                if (!enabled) return;
                onClose();
                onAction(key);
              }}
            >
              <span className="flex items-center gap-2.5">
                <Icon className="h-4 w-4" />
                {label}
              </span>
              {keys && <span className="ml-4 text-[10px] text-muted2">{keys}</span>}
            </button>
          ))}
        </div>
      ))}
    </div>,
    document.body,
  );
}
