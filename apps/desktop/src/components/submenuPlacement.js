// Where a context menu's submenu goes so all of it is in the window
// (GalleryContextMenu.jsx). `rect` is where it opened: to the right of its
// item, its top at the item's. Too low, it moves up by as much as it pokes
// out, but no higher than the window's top; too far right, it opens to the
// left of the menu instead. Returns {top, toLeft}, `top` in px from the item.

// Space kept between a menu and the window's edges.
const EDGE = 8;

export function submenuPlacement(rect, viewport) {
  const below = rect.bottom - (viewport.height - EDGE);
  const up = Math.max(0, Math.min(below, rect.top - EDGE));
  return { top: up ? -up : 0, toLeft: rect.right > viewport.width - EDGE };
}
