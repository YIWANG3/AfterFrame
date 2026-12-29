// The menu of the shapes that can be put into the edit: an area, a line, and a wash over the photo.
// Under the button it is opened from, or over it where there is no room, in the body: what the
// button is in clips and blurs. It is a layer while it is there (useDismiss), and goes by the
// keys as a frame's "⋯" menu does (frame/MoreMenu.jsx; docs/focus-design.md, rule 1).

import { Fragment, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Blend } from "lucide-react";
import { SHAPE_KINDS } from "../../../../shared/editDocument.mjs";
import { pressedByKeys } from "../../../ui/layers";
import useDismiss from "../../../ui/useDismiss";
import { Z } from "../../../ui/zIndex";
import { SHAPE_ICONS } from "../shapeIcons";

const MARGIN = 8;
const GAP = 6;

const ICONS = { ...SHAPE_ICONS, wash: Blend };
// The lines and the wash are each apart from what is over them.
const KINDS = [...SHAPE_KINDS.filter((kind) => kind !== "wash"), "wash"];
const STARTS = new Set(["line", "wash"]);

const itemsOf = (menu) => (menu ? [...menu.querySelectorAll('[role="menuitem"]')] : []);

/**
 * @param {object} props
 *   anchor: the button it is opened from, an element
 *   onPick(kind): one of editDocument's SHAPE_KINDS; the menu closes first
 *   onClose(): it is to be taken down
 */
export default function ShapeMenu({ anchor, onPick, onClose }) {
  const { t } = useTranslation("editor");
  const menuRef = useRef(null);
  const anchorRef = useRef(anchor);
  // Whether it was opened from the keys, or left by them.
  const keysRef = useRef(null);
  keysRef.current ??= pressedByKeys(anchor);
  useDismiss([menuRef, anchorRef], onClose);

  // Its middle on the button's, kept inside the window; measured before it is painted.
  const [at, setAt] = useState(null);
  useLayoutEffect(() => {
    const button = anchor.getBoundingClientRect();
    const box = menuRef.current.getBoundingClientRect();
    const x = Math.min(Math.max(MARGIN, button.left + (button.width - box.width) / 2), window.innerWidth - box.width - MARGIN);
    const below = button.bottom + GAP;
    setAt({ x, y: below + box.height > window.innerHeight - MARGIN ? Math.max(MARGIN, button.top - box.height - GAP) : below });
  }, [anchor]);

  // Opened from the keys, its first item has the focus once it is shown; taken down, the button
  // has it again where nothing else took it.
  const isShown = at !== null;
  useLayoutEffect(() => {
    if (isShown && keysRef.current) itemsOf(menuRef.current)[0]?.focus();
  }, [isShown]);
  useLayoutEffect(() => () => {
    if (!keysRef.current || !anchor.isConnected) return;
    // Its item is taken from the page after this: what had the focus is still in it.
    const focused = document.activeElement;
    if (!focused || focused === document.body || focused.closest("[data-shape-menu]")) anchor.focus();
  }, [anchor]);

  const onKeyDown = (event) => {
    const items = itemsOf(menuRef.current);
    const now = items.indexOf(document.activeElement);
    const to = { ArrowDown: now + 1, ArrowUp: now < 0 ? items.length - 1 : now - 1, Home: 0, End: items.length - 1 }[event.key];
    if (event.key === "Tab") {
      event.preventDefault();
      keysRef.current = true;
      onClose();
    } else if (to !== undefined) {
      event.preventDefault();
      items[(to + items.length) % items.length].focus();
    }
  };

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={t("insert.shape")}
      data-shape-menu="true"
      onKeyDown={onKeyDown}
      className="fixed min-w-[132px] rounded-md border border-border/60 bg-chrome p-1 shadow-menu"
      style={{ left: at?.x ?? 0, top: at?.y ?? 0, zIndex: Z.popover, visibility: at ? "visible" : "hidden" }}
    >
      {KINDS.map((kind) => {
        const Icon = ICONS[kind];
        return (
          <Fragment key={kind}>
            {STARTS.has(kind) && <div role="separator" className="mx-1 my-1 border-t border-border/60" />}
            <button
              type="button"
              role="menuitem"
              data-testid={`shape-${kind}`}
              onClick={() => {
                onClose();
                onPick(kind);
              }}
              className="flex w-full items-center gap-2.5 rounded-md px-3 py-1.5 text-left text-[12px] text-muted transition-colors hover:bg-hover hover:text-text"
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span className="min-w-0 truncate">{t(`shape.${kind}`)}</span>
            </button>
          </Fragment>
        );
      })}
    </div>,
    document.body,
  );
}
