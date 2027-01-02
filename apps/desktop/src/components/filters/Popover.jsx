// The facet chip and the panel it opens, the include / exclude switch at
// the top of a list, and the classes the bar's chips share.

import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Check, ChevronDown, CircleMinus } from "lucide-react";
import { Z } from "../../ui";
import { popoverOrigin } from "../../ui/surfaces";
import useDismiss from "../../ui/useDismiss";

// A facet's pill, a button of its own or the group of a few. The floating bar
// makes it 28 px and bare until it is on (index.css 6, .facet-pill); elsewhere,
// the condition groups' dialog, it is the 24 px fill written here.
export const FACET_PILL = "facet-pill flex h-6 items-center rounded-full text-[11px] transition-colors";
export const FACET_ON = "bg-[var(--fill-3)] text-text";
export const FACET_OFF = "bg-[var(--fill)] text-muted";
// One of a group's few.
export const FACET_ITEM = "facet-item inline-flex h-5 items-center gap-1 rounded-full px-1.5 text-[10.5px] transition-colors";

// Shared popover shell. The panel is portaled to <body> and fixed-positioned
// under the trigger, so it can't be clipped or covered by sibling panels
// (e.g. the Inspector) regardless of stacking context. `onSettle`: the user is
// closing it, and what it shows is still there, leaves one of its controls, or
// uses something elsewhere with a key, which may be for what is being moved here:
// Enter presses a button as it goes down, Space as it comes up (`click`).
export default function Popover({ label, active, summary, children, width = 220, excluded = false, onSettle }) {
  const [open, setOpen] = useState(false);
  const Marker = excluded ? CircleMinus : Check;
  const btnRef = useRef(null);
  const panelRef = useRef(null);
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const close = () => {
    onSettle?.();
    setOpen(false);
  };

  // Below the chip when the list fits there; otherwise above it, or pinned to
  // the window's bottom edge. A chip low on the screen (a group in the
  // condition-groups dialog, on a small window) must not open off-screen.
  // Re-placed when the list changes size (options arriving, a search).
  useLayoutEffect(() => {
    if (!open || !btnRef.current) return undefined;
    function place() {
      const r = btnRef.current.getBoundingClientRect();
      const estWidth = width === "auto" ? 480 : width;
      let left = r.left;
      if (left + estWidth > window.innerWidth - 8) left = Math.max(8, window.innerWidth - 8 - estWidth);
      const h = panelRef.current?.offsetHeight || 0;
      let top = r.bottom + 4;
      if (h && top + h > window.innerHeight - 8) {
        top = r.top - 4 - h >= 8 ? r.top - 4 - h : Math.max(8, window.innerHeight - 8 - h);
      }
      const transformOrigin = popoverOrigin(r, left, top);
      setPos((prev) => (prev.left === left && prev.top === top && prev.transformOrigin === transformOrigin
        ? prev : { left, top, transformOrigin }));
    }
    place();
    const observer = panelRef.current ? new ResizeObserver(place) : null;
    if (observer) observer.observe(panelRef.current);
    return () => observer?.disconnect();
  }, [open, width]);

  useDismiss([btnRef, panelRef], close, { enabled: open });
  const onUse = useEffectEvent((event) => { if (!event.repeat && !panelRef.current?.contains(event.target)) onSettle?.(); });
  useEffect(() => {
    if (!open) return undefined;
    const heard = (event) => onUse(event);
    window.addEventListener("keydown", heard, true);
    window.addEventListener("click", heard, true);
    return () => {
      window.removeEventListener("keydown", heard, true);
      window.removeEventListener("click", heard, true);
    };
  }, [open]);

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        aria-expanded={open}
        data-filter-active={active ? "true" : undefined}
        onClick={() => (open ? close() : setOpen(true))}
        data-excluded={excluded ? "true" : undefined}
        className={[
          FACET_PILL,
          "gap-1 px-2",
          active ? FACET_ON : `${FACET_OFF} hover:bg-[var(--fill-2)] hover:text-text`,
        ].join(" ")}
      >
        {active && <Marker aria-hidden="true" className="filter-marker hidden h-3 w-3 shrink-0" />}
        <span className="max-w-[160px] truncate">{active ? summary : label}</span>
        <ChevronDown className="h-3 w-3 shrink-0 text-muted2" />
      </button>
      {open && createPortal(
        <div
          ref={panelRef}
          data-popover-panel="true"
          className="motion-popover fixed rounded-lg border border-border/60 bg-chrome p-2 shadow-overlay"
          style={{ ...pos, width: width === "auto" ? undefined : width, zIndex: Z.popover }}
          onBlur={onSettle}
        >
          {typeof children === "function" ? children(close) : children}
        </div>,
        document.body,
      )}
    </>
  );
}

const MODE_LABELS = { any: "filter.match.any", by_group: "filter.match.byGroup", all: "filter.match.all", include: "filter.matchInclude", exclude: "filter.matchExclude" };

// The switch at the top of a facet's list: include / exclude, and for several
// tags any / all / exclude ("night AND neon", "none of these").
export function MatchModes({ modes, mode, onMode }) {
  const { t } = useTranslation("nav");
  return (
    <div className="mb-1.5 flex gap-1 rounded-full bg-[var(--fill)] p-0.5" data-facet-match="true">
      {modes.map((option) => (
        <button
          key={option}
          type="button"
          data-facet-mode={option}
          aria-pressed={mode === option}
          onClick={() => onMode(option)}
          className={[
            "h-5 flex-1 rounded-full text-[10px] transition-colors",
            mode === option ? "bg-[var(--fill-3)] text-text" : "text-muted2 hover:text-text",
          ].join(" ")}
        >
          {t(MODE_LABELS[option])}
        </button>
      ))}
    </div>
  );
}

// In the floating bar the shared scroll edge backs these actions. Inside a
// popover they keep their own fill beside the fields.
export const ACTION_CHIP = "facet-pill flex h-6 shrink-0 items-center gap-1 rounded-full bg-[var(--fill-2)] px-2 text-[11px] text-text transition-colors enabled:hover:bg-[var(--fill-3)]";

// What a facet's panel says when the photos in view give it nothing to offer
// (no camera data, a single ISO): its chip stays on the bar, ticked, and this
// is the answer to opening it.
export function EmptyNote({ children }) {
  if (!children) return null;
  return <div className="px-2 py-1 text-[11px] text-muted2" data-facet-empty="true">{children}</div>;
}
