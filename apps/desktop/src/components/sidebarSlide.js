// Hiding and showing the sidebar. Its column narrows frame by frame while the
// sidebar, fixed in width, goes out by the window's edge with it; the grid's
// cards follow by useSidebarReflow. The window has one sidebar, so this is one
// object, and none of it is React state: rendering the whole app for a toggle
// would drop the first frames of the motion.
import { useLayoutEffect, useSyncExternalStore } from "react";
import { bool, readPref, writePref } from "../utils/prefs";
import { Spring, reducedMotion } from "../utils/spring";

const PREF = "sidebarShown";
const open = new Spring(readPref(PREF, true, bool) ? 1 : 0); // 1 shown, 0 hidden
const listeners = new Set();
// The element whose columns these are, the sidebar's width, and the columns
// for a sidebar of so many pixels.
let panes = { frame: null, width: 0, columns: null };
let moving = false;
let raf = 0;
let last = 0;

const tell = (name, value) => { for (const listener of listeners) listener[name]?.(value); };

function paint() {
  const { frame, width, columns } = panes;
  if (!frame) return;
  frame.style.gridTemplateColumns = columns(width * open.x);
  frame.dataset.sidebar = open.t ? "shown" : "hidden";
  frame.toggleAttribute("data-sliding", moving);
  const mix = (shown, hidden) => (moving ? `calc(var(${shown}) * ${open.x} + var(${hidden}) * ${1 - open.x})` : "");
  for (const bar of frame.querySelectorAll(".app-toolbar")) bar.style.paddingLeft = mix("--lead-shown", "--lead-hidden");
  const button = frame.querySelector(":scope > .sidebar-toggle");
  if (button) button.style.transform = moving ? `translate(${mix("--toggle-shown", "--toggle-hidden")}, calc(var(--toggle-down) * ${open.x}))` : "";
  if (moving) tell("frame", open.x);
}

function rest() {
  cancelAnimationFrame(raf);
  tell("frame", open.x);
  moving = false;
  paint();
  tell("rest");
}

function tick(now) {
  open.step(Math.min(0.064, Math.max(0, now - last) / 1000));
  last = now;
  if (!open.busy) return rest();
  paint();
  raf = requestAnimationFrame(tick);
}

export const sidebarSlide = {
  shown: () => open.t === 1,
  moving: () => moving,
  width: () => panes.width,
  // The width the pane has over what it would have beside the sidebar.
  gained: () => (panes.frame && !open.t ? panes.width : 0),
  // `listener`: { start(), frame(open), rest(), change() }, all optional.
  subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  toggle() {
    if (!panes.frame) return;
    if (!moving) {
      tell("start");
      moving = true;
      last = performance.now();
      raf = requestAnimationFrame(tick);
    }
    open.t = open.t ? 0 : 1;
    writePref(PREF, open.t === 1);
    tell("change");
    if (reducedMotion()) { open.set(open.t); rest(); }
  },
};

const watch = (change) => sidebarSlide.subscribe({ change });
export const useSidebarShown = () => useSyncExternalStore(watch, sidebarSlide.shown);

// For the element that holds the panes: its columns are written here, not by
// React. `columns` null: a narrow page, whose sidebar is a drawer.
export function useSidebarPanes(ref, { width, columns }) {
  useLayoutEffect(() => {
    const frame = columns ? ref.current : null;
    if (panes.frame && panes.frame !== frame) {
      if (moving) { open.set(open.t); rest(); }
      panes.frame.style.gridTemplateColumns = "";
      delete panes.frame.dataset.sidebar;
    }
    panes = { frame, width, columns };
    paint();
  });
  useLayoutEffect(() => () => {
    if (moving) { open.set(open.t); rest(); }
    panes = { frame: null, width: 0, columns: null };
  }, []);
}
