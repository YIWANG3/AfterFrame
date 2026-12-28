// A button of the editor's top bar and the card it opens under itself: the photo's versions
// under its name, the export size (ExportMenu). The card is portaled to the body
// and is a layer while it is open (useDismiss): the editor's keys stand aside, Escape, a press
// elsewhere and Tab past its end close it. It is the editor's own: the version pressed in it is
// put in use while it is open. Opened from the keys, its first control has the
// focus, and closed, the button again where nothing else took it (docs/focus-design.md, rule 1).

import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { pressedByKeys } from "../../../ui/layers";
import useDismiss from "../../../ui/useDismiss";
import { Z } from "../../../ui/zIndex";

const MARGIN = 8;
const FOCUSABLE = "button:not(:disabled), input:not(:disabled), select:not(:disabled)";

/**
 * @param {object} props
 *   label: what the button shows; className: its classes; title, testId: its own
 *   align: which of the card's edges is on the button's: "center" (its middle) or "right"
 *   width: the card's
 *   children(close): what is in it
 */
export default function HeaderPopover({ label, className, title, testId, align = "right", width, disabled = false, children }) {
  const [isOpen, setOpen] = useState(false);
  const [at, setAt] = useState(null);
  const buttonRef = useRef(null);
  const cardRef = useRef(null);
  const areKeysRef = useRef(false);
  const close = () => setOpen(false);
  useDismiss([cardRef, buttonRef], (event) => {
    // A press elsewhere ends what is typed in it (the export's size): React hears no blur of a
    // field it is taking away.
    if (event.type !== "keydown" && cardRef.current?.contains(document.activeElement)) document.activeElement.blur();
    close();
  }, { enabled: isOpen, isOwn: true });

  useLayoutEffect(() => {
    if (!isOpen) {
      if (!areKeysRef.current) return;
      areKeysRef.current = false;
      const focused = document.activeElement;
      if (!focused || focused === document.body) buttonRef.current?.focus();
      return;
    }
    const button = buttonRef.current.getBoundingClientRect();
    const left = align === "center" ? (button.left + button.right - width) / 2 : button.right - width;
    setAt({ left: Math.min(Math.max(MARGIN, left), window.innerWidth - width - MARGIN), top: button.bottom + 6 });
  }, [isOpen, align, width]);
  // Once it is shown: what is hidden takes no focus.
  const isShown = isOpen && at !== null;
  useLayoutEffect(() => {
    if (isShown && areKeysRef.current) cardRef.current.querySelector(FOCUSABLE)?.focus();
  }, [isShown]);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        data-testid={testId}
        title={title}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        disabled={disabled}
        className={className}
        onClick={(event) => {
          areKeysRef.current = pressedByKeys(event.currentTarget);
          setAt(null);
          setOpen((was) => !was);
        }}
      >
        {label}
      </button>
      {isOpen && createPortal(
        <div
          ref={cardRef}
          role="dialog"
          aria-label={title}
          data-header-popover={testId}
          className="fixed overflow-y-auto rounded-xl border border-border/60 bg-chrome shadow-overlay"
          style={{ left: at?.left ?? 0, top: at?.top ?? 0, width, maxHeight: "calc(100vh - 64px)", zIndex: Z.popover, visibility: at ? "visible" : "hidden" }}
          onKeyDown={(event) => {
            if (event.key !== "Tab") return;
            const all = [...cardRef.current.querySelectorAll(FOCUSABLE)];
            const end = event.shiftKey ? all[0] : all.at(-1);
            if (document.activeElement !== end) return;
            event.preventDefault();
            areKeysRef.current = true;
            close();
            buttonRef.current?.focus();
          }}
        >
          {children(close)}
        </div>,
        document.body,
      )}
    </>
  );
}
