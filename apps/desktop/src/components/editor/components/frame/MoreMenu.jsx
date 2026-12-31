// A "⋯" beside a template or a logo of mine, always shown, and the short menu it opens
// (rename, duplicate, delete): no control waits for the pointer to hover over its cell. Or
// another button that opens a short menu so (the template's deleted elements, to put back).
// The menu is portaled to the body and fixed, as the layers menu is (LayerMenu.jsx): the
// template strip scrolls sideways and the panel clips what hangs out of it. While it is
// open it is a layer (useDismiss): the editor's keys stand aside, Escape closes it alone.
// Opened from the keys, it has the focus: the arrows, Home and End go through its items,
// Tab closes it, and closed by Escape, by its button or by an item that puts the focus
// nowhere, the focus is on its button again (docs/focus-design.md, rule 1). The menu is at
// the end of the page: else the keys could not get to it before the rest of the panel.

import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MoreHorizontal } from "lucide-react";
import { pressedByKeys } from "../../../../ui/layers";
import useDismiss from "../../../../ui/useDismiss";
import { Z } from "../../../../ui/zIndex";

const MARGIN = 8;

const MORE = "flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-muted2 transition-colors hover:bg-hover hover:text-text";

/**
 * @param {object} props
 *   title: the button's name (border.more)
 *   items: [{ key, icon, label, onSelect(event), data, disabled, title }], in order: `icon` may be
 *     left out, `data` are the item's own attributes, a `disabled` one's `title` says why
 *   data: the button's own attributes (data-frame-template-more, data-my-logo-more)
 *   children, className: what the button shows and its classes, if not a "⋯"
 */
export default function MoreMenu({ title, items, data = {}, children = null, className = MORE }) {
  // The button's box when the menu is open, else null.
  const [anchor, setAnchor] = useState(null);
  const buttonRef = useRef(null);
  const menuRef = useRef(null);
  // Whether it was opened from the keys.
  const keysRef = useRef(false);
  const close = () => setAnchor(null);
  useDismiss([menuRef, buttonRef], close, { enabled: !!anchor });

  // Under the button, its right edge on the button's, kept inside the window; measured
  // before it is painted.
  const [at, setAt] = useState(null);
  useLayoutEffect(() => {
    if (!anchor) return;
    const box = menuRef.current?.getBoundingClientRect();
    if (!box) return;
    const x = Math.min(Math.max(MARGIN, anchor.right - box.width), window.innerWidth - box.width - MARGIN);
    const below = anchor.bottom + 4;
    const y = below + box.height > window.innerHeight - MARGIN ? Math.max(MARGIN, anchor.top - box.height - 4) : below;
    setAt({ x, y });
  }, [anchor]);

  // Opened from the keys: its first item has the focus once it is shown. Closed, the button
  // has it again where nothing else took it (an item that renames in place keeps its field).
  const openRef = useRef(false);
  useLayoutEffect(() => {
    if (anchor) {
      openRef.current = true;
      if (at && keysRef.current) itemsOf(menuRef.current)[0]?.focus();
      return;
    }
    if (!openRef.current) return;
    openRef.current = false;
    const keys = keysRef.current;
    keysRef.current = false;
    const focused = document.activeElement;
    if (keys && (!focused || focused === document.body) && buttonRef.current?.isConnected) buttonRef.current.focus();
  }, [anchor, at]);

  // The arrows, Home and End through the items, round; Tab out of it to its button.
  const onMenuKeyDown = (event) => {
    const items = itemsOf(menuRef.current);
    const now = items.indexOf(document.activeElement);
    const to = { ArrowDown: now + 1, ArrowUp: now < 0 ? items.length - 1 : now - 1, Home: 0, End: items.length - 1 }[event.key];
    if (event.key === "Tab") {
      event.preventDefault();
      keysRef.current = true;
      close();
      return;
    }
    if (to === undefined || !items.length) return;
    event.preventDefault();
    items[(to + items.length) % items.length].focus();
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        title={title}
        aria-label={title}
        aria-haspopup="menu"
        aria-expanded={!!anchor}
        onClick={(event) => {
          keysRef.current = pressedByKeys(event.currentTarget);
          if (anchor) { close(); return; }
          const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
          setAt(null);
          setAnchor({ left, right, top, bottom });
        }}
        className={className}
        {...data}
      >
        {children ?? <MoreHorizontal className="h-3 w-3" />}
      </button>
      {anchor && createPortal(
        <div
          ref={menuRef}
          role="menu"
          data-frame-more-menu="true"
          onKeyDown={onMenuKeyDown}
          className="fixed min-w-[140px] max-w-[260px] rounded-md border border-border/60 bg-chrome p-1 shadow-menu"
          style={{ left: at?.x ?? anchor.left, top: at?.y ?? anchor.bottom + 4, zIndex: Z.popover, visibility: at ? "visible" : "hidden" }}
        >
          {items.map(({ key, icon: Icon, label, onSelect, data: own = {}, disabled = false, title: hint }) => (
            <button
              key={key}
              type="button"
              role="menuitem"
              data-menu-item={key}
              title={hint}
              aria-disabled={disabled || undefined}
              {...own}
              onClick={(event) => {
                if (disabled) return;
                close();
                onSelect(event);
              }}
              className={[
                "flex w-full items-center gap-2.5 rounded-md px-3 py-1.5 text-left text-[12px] transition-colors",
                disabled ? "cursor-default text-muted2/50" : "text-muted hover:bg-hover hover:text-text",
              ].join(" ")}
            >
              {Icon && <Icon className="h-4 w-4 shrink-0" />}
              <span className="min-w-0 truncate">{label}</span>
            </button>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}

const itemsOf = (menu) => (menu ? [...menu.querySelectorAll('[role="menuitem"]')] : []);
