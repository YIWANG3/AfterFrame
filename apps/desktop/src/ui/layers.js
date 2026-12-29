import { createContext, createElement, useCallback, useContext, useLayoutEffect, useRef } from "react";
import { shouldIgnoreKey } from "../components/editor/keys";
import { escapeTarget, insertLayer, isWorking, keyOwner as ownerOf, modalScope, removeLayer } from "./layerStack";
import { BUTTON_LIKE, POINTER_FOCUS_ATTR } from "./buttonLike";

// Who a key belongs to while something is open over the app
// (docs/focus-design.md 7.5 A).
//
// Every layer that opens over the app registers here while it is open: each
// Modal, each popover and menu (useDismiss), the lightbox, the editor, the
// collage. They stack in the order they opened (ui/layerStack.js has the
// rules and the options a layer passes).
//
//  - Escape goes to the top layer only. One listener, on document, in the
//    bubble phase: a field that handled Escape itself (an inline rename
//    cancelling, the shortcut recorder) marks it with preventDefault, and the
//    layers leave it alone; once a layer has it, nothing below hears it. Held
//    down it is one press: it closes one layer, not each one under it in turn.
//  - The views below the top layer stand aside: a key listener asks
//    ownsKeys(layer), or the function useOwnsKeys() returns, before acting.
//  - A modal keeps the keys aimed behind it (at focus it left on the page)
//    from reaching anything there: they stop at document, in the capture
//    phase. Escape and the app-wide shortcuts (⌘,) still get through.

const list = [];

const LayerContext = createContext(null);

// The layer `children` are inside: what their own layers open over, and
// what useOwnsKeys() asks about.
export function LayerScope({ layer, children }) {
  return createElement(LayerContext.Provider, { value: layer }, children);
}

// Registers a layer while `open`. `options` (layerStack.js) are read when a
// key arrives, so a closure passed inline is always the current one.
export function useLayer(open, options) {
  const parent = useContext(LayerContext);
  const ref = useRef(null);
  ref.current ??= { parent: null, options: null };
  const layer = ref.current;
  layer.parent = parent;
  layer.options = options;
  useLayoutEffect(() => {
    if (!open) return undefined;
    install();
    insertLayer(list, layer);
    return () => { removeLayer(list, layer); };
  }, [open, layer]);
  return layer;
}

// The layer that has the keyboard, or null when the library's views do.
export function keyOwner() {
  return ownerOf(list);
}

// Whether a listener inside `layer` (null: under every layer) may act on a key.
export function ownsKeys(layer) {
  return ownerOf(list) === (layer ?? null);
}

// Whether what waits for the view of `layer` can go on in it: nothing is open over it but
// cards of its own, though those have the keys.
export function goesOn(layer) {
  return isWorking(list, layer);
}

// Begins to watch what opens over the app: what it gives says whether anything has since, a
// layer that was open then (the menu a command was chosen from) being none.
export function watchLayers() {
  const before = new Set(list);
  return () => list.some((layer) => !before.has(layer));
}

// ownsKeys for the layer this component is inside.
export function useOwnsKeys() {
  const layer = useContext(LayerContext);
  return useCallback(() => ownsKeys(layer), [layer]);
}

// A bare Space or Return on a button the keyboard focused is the button's,
// not a shortcut's. A mouse click gives a button's focus up (ui/pointerFocus),
// so a focused button is one the user Tabbed to. Not one the pointer left
// focus on all the same (a dragged sidebar entry keeps it: data-pointer-focus),
// nor a slider, which Space and Return do nothing to, nor a control outside
// `within` (the surface asking: focus left behind the editor is not the
// editor's). A grid's own items are the exception too: Space on a gallery card
// opens the lightbox.
const GRID_ITEMS = "[data-gallery-item], [data-sticker-card]";
export function keyPressesControl(event, within = null) {
  if (event.key !== " " && event.key !== "Enter") return false;
  if (event.metaKey || event.ctrlKey || event.altKey) return false;
  const target = event.target;
  if (!(target instanceof Element) || !target.matches(BUTTON_LIKE)) return false;
  if (!keyboardFocused(target) || target.matches('input[type="range"]')) return false;
  if (within && !within.contains(target)) return false;
  return !target.closest(GRID_ITEMS);
}

// Whether a key's target has the keyboard's focus: focused when the key arrived, and
// still (not a control a click had just focused and has given up since, ui/pointerFocus.js
// on this keydown), and not focus the pointer left there (data-pointer-focus).
export function keyboardFocused(target) {
  return target instanceof Element && target === document.activeElement && !target.hasAttribute(POINTER_FOCUS_ATTR);
}

// Whether `control`, in its click, was pressed by the keys. One they had focused keeps their
// focus where the mouse clicks it (ui/pointerFocus.js), so what was pressed last says so too.
export function pressedByKeys(control) {
  return !isPointers && keyboardFocused(control);
}

function onEscape(event) {
  if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
  const layer = escapeTarget(list, shouldIgnoreKey(event));
  if (!layer) return;
  event.preventDefault();
  event.stopPropagation();
  if (!event.repeat) layer.options.onEscape(event);
}

function guardModal(event) {
  if (event.key === "Escape") return;
  const scope = modalScope(list);
  if (!scope) return;
  const target = event.target;
  if (target instanceof Node && scope.some((layer) => layer.options.contains?.(target))) return;
  if (isAppShortcut(event)) return;
  event.stopPropagation();
}

// The app-wide shortcuts (⌘, and ⌘/) work over a modal. App says which keys
// they are: the shortcut store is not something every Modal should import.
let isAppShortcut = () => false;
export function setAppShortcuts(test) {
  isAppShortcut = test;
}

// The pointer was pressed last, and no key since.
let isPointers = false;

let installedOn = null;
function install() {
  if (typeof document === "undefined" || installedOn === document) return;
  installedOn = document;
  document.addEventListener("pointerdown", () => { isPointers = true; }, true);
  document.addEventListener("keydown", () => { isPointers = false; }, true);
  document.addEventListener("keydown", guardModal, true);
  document.addEventListener("keydown", onEscape);
}

// For a layer's `contains`: inside any of these refs' nodes.
export function insideRefs(...refs) {
  return (target) => refs.some((ref) => ref?.current?.contains?.(target));
}
