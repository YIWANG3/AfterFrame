// The grid while the sidebar goes away or comes back (sidebarSlide.js): the
// same photos in the same columns, each on its way between where the two
// widths put it. The cards are written to directly, a frame at a time; the
// layout React holds stays the old one until the motion rests.
import { useEffect, useEffectEvent, useRef } from "react";
import { sidebarSlide } from "./sidebarSlide";

const mix = (hidden, shown, open) => hidden + (shown - hidden) * open;
const heightOf = (entry) => entry.height ?? entry.imgHeight;

// `measure(top)` takes the pane's width again, with the scroll position to
// rest at. `layoutAt(gained)` lays the grid out for either end.
export function useSidebarReflow({ containerRef, contentRef, layout, layoutAt, entries, gained, headerHeight, insets, viewportHeight, dense, measure, onSheet }) {
  const flight = useRef(null);
  const back = useRef(null); // where the other end was scrolled to, last time

  const start = useEffectEvent(() => {
    const node = containerRef.current;
    flight.current = null;
    if (!node || !entries.length || dense) return;
    const other = layoutAt(gained ? 0 : sidebarSlide.width());
    if (!other) return;
    const at = node.scrollTop;
    const origin = at - headerHeight;
    // The top row in view keeps its height on screen; the top of the grid
    // stays the top.
    const first = layout.positions.indexOf(entries[0]);
    const index = new Map();
    let anchor = -1;
    for (let i = first, left = entries.length; left && i < layout.positions.length; i += 1) {
      const entry = layout.positions[i];
      if (entry !== entries[entries.length - left]) continue;
      left -= 1;
      index.set(entry.item.asset_id, i);
      if (anchor < 0 && entry.top + heightOf(entry) / 2 >= origin) anchor = i;
    }
    let there = at;
    if (back.current?.at === at && back.current.layout === layout) there = back.current.there;
    else if (origin > 0 && anchor >= 0) there = at + other.positions[anchor].top - layout.positions[anchor].top;
    const total = Math.ceil(other.totalHeight ?? other.containerHeight ?? 0);
    there = Math.max(0, Math.min(there, headerHeight + insets.top + total + insets.bottom - viewportHeight));
    const ends = gained
      ? { hidden: { layout, scroll: at }, shown: { layout: other, scroll: there } }
      : { hidden: { layout: other, scroll: there }, shown: { layout, scroll: at } };
    flight.current = { index, at, ...ends };
  });

  const frame = useEffectEvent((open) => {
    const now = flight.current;
    if (!now || !contentRef.current) return;
    const { hidden, shown, at } = now;
    for (const card of contentRef.current.querySelectorAll("[data-gallery-item]")) {
      const i = now.index.get(card.dataset.assetId);
      if (i === undefined) continue;
      const a = hidden.layout.positions[i];
      const b = shown.layout.positions[i];
      const width = `${mix(a.width, b.width, open)}px`;
      const height = mix(heightOf(a), heightOf(b), open);
      const box = card.parentElement.style;
      box.left = `${mix(a.left, b.left, open)}px`;
      box.top = `${mix(a.top - hidden.scroll, b.top - shown.scroll, open) + at}px`;
      card.style.width = width;
      card.style.setProperty("--img-w", width);
      card.style.setProperty("--img-h", `${height}px`);
      card.firstElementChild.style.height = `${height}px`;
    }
    // The lines above and below a run of photos go with them.
    for (const line of contentRef.current.querySelectorAll("[data-section-line]")) {
      const [a, b] = [hidden, shown].map((end) => end.layout.lines?.[line.dataset.sectionLine]?.[line.dataset.sectionPart === "foot" ? "foot" : "top"]);
      if (a != null && b != null) line.style.top = `${mix(a - hidden.scroll, b - shown.scroll, open) + at}px`;
    }
  });

  const rest = useEffectEvent(() => {
    const now = flight.current;
    flight.current = null;
    const node = containerRef.current;
    if (!node) return;
    if (!now) { measure(); return; }
    const to = sidebarSlide.gained() ? now.hidden : now.shown;
    const from = sidebarSlide.gained() ? now.shown : now.hidden;
    // The user may have scrolled meanwhile.
    const moved = node.scrollTop - now.at;
    contentRef.current.style.height = `${Math.ceil(to.layout.totalHeight ?? to.layout.containerHeight ?? 0)}px`;
    // The cards as they lie in the layout, without the borrowed scroll.
    for (const card of contentRef.current.querySelectorAll("[data-gallery-item]")) {
      const i = now.index.get(card.dataset.assetId);
      if (i !== undefined) card.parentElement.style.top = `${to.layout.positions[i].top}px`;
    }
    for (const line of contentRef.current.querySelectorAll("[data-section-line]")) {
      const top = to.layout.lines?.[line.dataset.sectionLine]?.[line.dataset.sectionPart === "foot" ? "foot" : "top"];
      if (top != null) line.style.top = `${top}px`;
    }
    node.scrollTop = to.scroll + moved;
    back.current = moved ? null : { at: node.scrollTop, layout: to.layout, there: from.scroll };
    measure();
  });

  // One canvas has nothing to write to: the contact sheet is laid out for the
  // end at once and draws its own way there (useGalleryZoom).
  const change = useEffectEvent(() => {
    if (dense && entries.length) onSheet();
  });

  useEffect(() => sidebarSlide.subscribe({
    change: () => change(),
    start: () => start(),
    frame: (open) => frame(open),
    rest: () => rest(),
  }), []);
}
