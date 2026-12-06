// A "⋯" beside a template or a logo of mine, always shown, and the short menu it opens
// (rename, duplicate, delete): no control waits for the pointer to hover over its cell. Or
// another button that opens a short menu so (the template's deleted elements, to put back).
// The menu is portaled to the body and fixed, as the layers menu is (LayerMenu.jsx): the
// template strip scrolls sideways and the panel clips what hangs out of it. While it is
// open it is a layer (useDismiss): the editor's keys stand aside, Escape closes it alone.

import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MoreHorizontal } from "lucide-react";
import useDismiss from "../../../../ui/useDismiss";
import { Z } from "../../../../ui/zIndex";

const MARGIN = 8;

const MORE = "flex h-4 w-4 shrink-0 items-center justify-center rounded text-muted2 transition-colors hover:bg-hover hover:text-text";

/**
 * @param {object} props
 *   title: the button's name (border.more)
 *   items: [{ key, icon, label, onSelect(event), data }], in order: `icon` may be left out,
 *     `data` are the item's own attributes
 *   data: the button's own attributes (data-frame-template-more, data-my-logo-more)
 *   children, className: what the button shows and its classes, if not a "⋯"
 */
export default function MoreMenu({ title, items, data = {}, children = null, className = MORE }) {
  // The button's box when the menu is open, else null.
  const [anchor, setAnchor] = useState(null);
  const buttonRef = useRef(null);
  const menuRef = useRef(null);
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
          className="fixed min-w-[140px] max-w-[260px] rounded-md border border-border/60 bg-chrome p-1 shadow-menu"
          style={{ left: at?.x ?? anchor.left, top: at?.y ?? anchor.bottom + 4, zIndex: Z.popover, visibility: at ? "visible" : "hidden" }}
        >
          {items.map(({ key, icon: Icon, label, onSelect, data: own = {} }) => (
            <button
              key={key}
              type="button"
              role="menuitem"
              data-menu-item={key}
              {...own}
              onClick={(event) => {
                close();
                onSelect(event);
              }}
              className="flex w-full items-center gap-2.5 rounded-md px-3 py-1.5 text-left text-[12px] text-muted transition-colors hover:bg-hover hover:text-text"
            >
              {Icon && <Icon className="h-3.5 w-3.5 shrink-0" />}
              <span className="min-w-0 truncate">{label}</span>
            </button>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}
