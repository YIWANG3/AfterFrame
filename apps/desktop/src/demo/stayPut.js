// In the site's page, a demo must never move the page: scrollIntoView and
// focus scroll every scroller up the chain, through the iframe's edge, so a
// demo half off the screen would pull the page back to itself. Inside, both
// still scroll what's inside.

function nearestOffset(start, end, viewStart, viewEnd, where) {
  if (where === "start") return start - viewStart;
  if (where === "end") return end - viewEnd;
  if (where === "center") return (start + end) / 2 - (viewStart + viewEnd) / 2;
  // "nearest": not at all when it fits in view already.
  if (start >= viewStart && end <= viewEnd) return 0;
  if (start < viewStart && end > viewEnd) return 0;
  return Math.abs(start - viewStart) < Math.abs(end - viewEnd) ? start - viewStart : end - viewEnd;
}

function scrollWithin(el, options) {
  const { block = "start", inline = "nearest", behavior = "auto" } =
    typeof options === "object" && options ? options : { block: options === false ? "end" : "start" };
  for (let box = el.parentElement; box; box = box.parentElement) {
    const root = box === document.documentElement;
    const { overflowX, overflowY } = getComputedStyle(box);
    const scrolls = (overflow) => root || overflow === "auto" || overflow === "scroll" || overflow === "hidden";
    const target = el.getBoundingClientRect();
    const view = root ? { top: 0, left: 0, bottom: innerHeight, right: innerWidth } : box.getBoundingClientRect();
    const dy = scrolls(overflowY) && box.scrollHeight > box.clientHeight
      ? nearestOffset(target.top, target.bottom, view.top, view.bottom, block) : 0;
    const dx = scrolls(overflowX) && box.scrollWidth > box.clientWidth
      ? nearestOffset(target.left, target.right, view.left, view.right, inline) : 0;
    if (dx || dy) box.scrollBy({ left: dx, top: dy, behavior });
  }
}

export function stayPut() {
  Element.prototype.scrollIntoView = function scrollIntoView(options) { scrollWithin(this, options); };
  const focus = HTMLElement.prototype.focus;
  HTMLElement.prototype.focus = function focusInside(options) {
    focus.call(this, { ...options, preventScroll: true });
    if (!options?.preventScroll) scrollWithin(this, { block: "nearest", inline: "nearest" });
  };
}
