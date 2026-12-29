// Apple's map as the photo map's base (macOS). The map itself is native and
// lies under the whole page (native/map-view.mm); the page lets it through by
// leaving a hole in the two backgrounds between it and the window (map.css,
// data-map-hole). It follows this map's camera on every move.
import api from "../../api";
import { appleParts, worldView } from "./onlineBase";

const HOLED = ["#root", ".noise-overlay > .grid > section.bg-app"];

// Written only when it changes: a pan moves the camera sixty times a second
// and the hole never.
function cutHole(rect) {
  document.documentElement.toggleAttribute("data-map-hole", !!rect);
  if (!rect) return;
  for (const selector of HOLED) {
    const element = document.querySelector(selector);
    if (!element) continue;
    const box = element.getBoundingClientRect();
    const hole = { top: rect.top - box.top, left: rect.left - box.left, width: rect.width, height: rect.height };
    for (const [side, px] of Object.entries(hole)) {
      const name = `--hole-${side}`, value = `${px}px`;
      if (element.style.getPropertyValue(name) !== value) element.style.setProperty(name, value);
    }
  }
}

// onAvailable(boolean): there is a map to show.
// onShown(boolean): it is what is seen right now (the drawer is open, and it
// has a picture of this place).
export function createAppleBase({ map, container, dark, satellite, onAvailable, onShown }) {
  let opened = false, drawn = false, waiting = false, visible = true, gone = false;
  let available = false, shown = false;
  let last = null;

  const settle = () => {
    const nowAvailable = opened && drawn && navigator.onLine;
    if (nowAvailable !== available) { available = nowAvailable; onAvailable(available); }
    const rect = container.getBoundingClientRect();
    const nowShown = available && visible && !waiting;
    cutHole(nowShown ? rect : null);
    if (nowShown !== shown) { shown = nowShown; onShown(shown); }
    return rect;
  };

  // The hole and the camera go together: the page paints the one as the main
  // process moves the other.
  function sync() {
    if (!opened || gone) return;
    const rect = settle();
    const { width, height } = rect;
    if (!width || !height) {
      api.nativeMapCamera({ x: 0, y: 0, width: 0, height: 0, west: 0, north: 0, across: 0, visible: false, dark: dark(), satellite: satellite() });
      return;
    }
    const { lng, lat } = map.getCenter();
    const view = worldView({ width, height, lng, lat, zoom: map.getZoom() });
    const { wide, parts } = appleParts({ width, ...view });
    // Where the map with Apple's mark begins: the page's link lies over it.
    container.parentElement?.style.setProperty("--apple-mark", `${wide ? parts.find((part) => part.marked).x : 0}px`);
    Promise.resolve(api.nativeMapCamera({
      x: rect.left, y: rect.top, width, height,
      ...view, wide, parts,
      // Drawing under the page before it is let through, so that it is ready.
      visible: visible && navigator.onLine,
      dark: dark(), satellite: satellite(),
    })).then((state) => { last = state; }).catch(() => {});
  }

  const unsubscribe = api.onNativeMap((what) => {
    // "drawn" is complete, without an error; after a failure it means that
    // the map is back. "waiting": it has no picture of this place yet, only an
    // empty grid. The offline map does until it has; the rest stays as it is.
    waiting = what === "waiting";
    if (!waiting) drawn = what === "drawn";
    sync();
  });
  // Its place on the page changes with its size, or with that of anything
  // around it (the filter bar opening above it, the sidebar).
  const around = new ResizeObserver(sync);
  for (let element = container; element && element !== document.body; element = element.parentElement) around.observe(element);
  window.addEventListener("online", sync);
  window.addEventListener("offline", sync);
  map.on("move", sync);
  map.on("resize", sync);

  Promise.resolve(api.nativeMapOpen({ dark: dark(), satellite: satellite() })).then((ok) => {
    if (gone) { if (ok) api.nativeMapClose(); return; }
    opened = !!ok;
    sync();
  }).catch(() => {});

  return {
    sync,
    restyle: sync,
    setVisible(next) { visible = next; sync(); },
    state: () => last,
    destroy() {
      gone = true;
      unsubscribe?.();
      around.disconnect();
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
      map.off("move", sync);
      map.off("resize", sync);
      cutHole(null);
      if (opened) api.nativeMapClose();
    },
  };
}
