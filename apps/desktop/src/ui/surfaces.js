export const CARD_FRAME = "rounded-xl border p-3";

// Pin the pivot to the panel even when it flips or shifts at a window edge.
// CSS resolves the bounds again when its contents resize.
export function menuOrigin(x, y, left, top) {
  return `clamp(0px, ${x - left}px, 100%) clamp(0px, ${y - top}px, 100%)`;
}

export function popoverOrigin(rect, left, top) {
  return menuOrigin(rect.left + rect.width / 2, rect.top + rect.height / 2, left, top);
}
