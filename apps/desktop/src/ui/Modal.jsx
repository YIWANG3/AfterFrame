import { useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import cx from "./cx";
import { LayerScope, useLayer } from "./layers";
import { Z } from "./zIndex";

// Shared overlay shell: fixed backdrop + centered card + Escape/backdrop
// close + named z-index. Replaces the hand-rolled `fixed inset-0` shells,
// each of which wired its own Escape listener and invented its own z number.
//
//   z          key into the Z ladder (default "overlayTop") or a number
//   backdrop   "dim" (black/45 + slight blur) | "app" (app-tinted: settings,
//              confirm, dialogs) | "none" (the child paints the whole screen)
//   escape     true (or "capture", which used to mean the same over the view
//              below): Escape closes | false: the caller owns Escape. The
//              shell is a modal layer (ui/layers.js): Escape goes to the top
//              layer only, and keys aimed behind it don't reach the views
//              there.
//   portal     render into document.body, so the shell is compared with the
//              body-portaled popovers rather than with its parent's layer
//   card       false to render children bare (caller draws its own surface)
//   size       the card's dimensions, replacing the default — Tailwind orders
//              arbitrary values alphabetically, so a `max-w-[360px]` appended
//              to the default `max-w-[380px]` would lose
//   className  extra classes on the card (layout, padding)
//   cardProps  attributes on the card (role, aria-label, data-* hooks)
//   ...rest    attributes on the root (ref, tabIndex, data-top-layer, key handlers)
//
// The root carries data-layer="<rung>" (the z key): index.css keys the Tahoe
// skin and the window drag regions on it, since the rung is an inline style,
// not a class. The hand-rolled full-screen surfaces (Lightbox, EditorOverlay,
// CollageOverlay) set the same attribute themselves.
const BACKDROPS = {
  dim: "bg-black/45 backdrop-blur-[2px]",
  app: "bg-app/80 backdrop-blur-sm",
  none: "",
};

export default function Modal({
  onClose,
  z = "overlayTop",
  backdrop = "dim",
  escape = true,
  portal = false,
  card = true,
  size = "w-full max-w-[380px]",
  className = "",
  rootClassName = "",
  cardProps,
  children,
  ref,
  ...rest
}) {
  const rootRef = useRef(null);
  const zIndex = typeof z === "number" ? z : Z[z] ?? Z.overlayTop;
  const layer = useLayer(true, {
    kind: "modal",
    z: zIndex,
    onEscape: escape ? () => onClose?.() : null,
    contains: (target) => !!rootRef.current?.contains(target),
  });
  const setRoot = useCallback((node) => {
    rootRef.current = node;
    if (typeof ref === "function") ref(node);
    else if (ref) ref.current = node;
  }, [ref]);

  const node = (
    <div
      data-layer={typeof z === "string" ? z : undefined}
      {...rest}
      ref={setRoot}
      className={cx("fixed inset-0 flex items-center justify-center px-5", BACKDROPS[backdrop] ?? BACKDROPS.dim, rootClassName)}
      style={{ zIndex }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose?.();
      }}
    >
      {card ? (
        <div
          {...cardProps}
          className={cx(size, "motion-dialog overflow-hidden rounded-xl border border-border/60 bg-chrome shadow-overlay", className)}
        >
          {children}
        </div>
      ) : (
        children
      )}
    </div>
  );
  return <LayerScope layer={layer}>{portal ? createPortal(node, document.body) : node}</LayerScope>;
}
