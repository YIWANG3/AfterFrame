import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { keyOwner } from "../ui/layers";
import { anchorOf, heightOf, keptCard } from "./galleryLayout";
import { sidebarSlide } from "./sidebarSlide";

// All layouts share a scroll origin. Keep the pinch target, selected photo
// or nearest visible row at the same height as its neighbours reflow: at
// another size, and as photos come in ahead of them. `items` is what is laid
// out, `place` which place they are of (useWorkspace's gridPlace), null for
// what typing leaves of it.
export function useGalleryZoom({ containerRef, contentRef, layout, items, place, thumbSize, displayMode, onZoom,
  scrollTop, setScrollTop, headerHeight, viewportHeight, selectedAssetId, hit, getContentPoint }) {
  const pinch = useRef({ at: 0, delta: 0 });
  const pointer = useRef(null);
  const wheel = useEffectEvent((event) => {
    if (!event.ctrlKey || event.deltaMode || !onZoom || keyOwner()) return;
    event.preventDefault();
    const p = pinch.current;
    if (event.timeStamp - p.at > 180 || p.delta * event.deltaY < 0) p.delta = 0;
    p.at = event.timeStamp;
    p.delta += event.deltaY;
    if (Math.abs(p.delta) < 12) return;
    pointer.current = hit(getContentPoint(event.clientX, event.clientY))?.asset_id;
    onZoom(-Math.sign(p.delta));
    p.delta = 0;
  });
  const ready = !!layout?.positions.length;
  useEffect(() => {
    const node = containerRef.current;
    const listener = (event) => wheel(event);
    node?.addEventListener("wheel", listener, { passive: false });
    return () => node?.removeEventListener("wheel", listener);
  }, [containerRef, ready]);

  const previous = useRef(null);
  const [flight, setFlight] = useState(null);
  useLayoutEffect(() => {
    const node = containerRef.current;
    const old = previous.current;
    // A picture saved, an import: what is on screen stays there. At the top
    // of the gallery that is its top, with the new photos. While the sidebar
    // moves, its motion has the cards and the scroll (useSidebarReflow).
    const isSamePlace = node && layout?.positions.length && old && old.items !== items && place && old.place?.id === place.id;
    const reordered = isSamePlace && old.place.answer !== place.answer;
    // At the top too where a search that answered again put the selected
    // photo further on than the screen goes.
    const keeps = isSamePlace && !sidebarSlide.moving() && (node.scrollTop > 0
      || (reordered && layout.positions.find((entry) => entry.item.asset_id === selectedAssetId)?.top > viewportHeight));
    // Where it was: shorter than before, it may not go that far down any more,
    // and then the browser has put it back to its end already.
    const end = node ? node.scrollHeight - node.clientHeight : 0;
    const isCut = keeps && end - node.scrollTop < 1;
    const was = keeps ? Math.max(node.scrollTop - headerHeight, isCut ? old.scroll : -Infinity) : 0;
    const kept = keeps ? keptCard(old.layout.positions, layout.positions,
      { scroll: was, viewportHeight, wanted: [selectedAssetId], reordered }) : null;
    const to = kept && headerHeight + was + kept.by;
    // Within a pixel or two of it is at the end: the rows' heights are
    // fractions, and a screen may scroll by whole pixels only.
    const leavesEnd = kept?.id === selectedAssetId && end - to >= 2;
    if (!node || !layout?.positions.length) { previous.current = null; return; }
    if (old && (old.size !== thumbSize || old.pitch !== layout.pitch || old.mode !== displayMode)) {
      const boxes = new Map();
      for (const entry of old.layout.positions) {
        const top = entry.top - old.scroll;
        const height = heightOf(entry);
        if (top + height < 0 || top > viewportHeight) continue;
        const id = entry.item.asset_id;
        boxes.set(id, { left: entry.left, top, width: entry.width, height, image: old.cards?.get(id)?.querySelector("img"),
          stamp: entry.item.preview_updated_at, path: entry.item.preview_path });
      }
      const anchor = anchorOf(old.layout.positions, { scroll: old.scroll, viewportHeight, wanted: [pointer.current, selectedAssetId] })?.item.asset_id;
      pointer.current = null;
      const target = layout.positions.find((entry) => entry.item.asset_id === anchor);
      const start = boxes.get(anchor);
      if (target && start) {
        const top = target.top - start.top + (heightOf(target) - start.height) / 2;
        const group = thumbSize === 0 && layout.groups?.find((g) => target.top >= g.top && target.top < g.top + g.height);
        node.scrollTop = headerHeight + (group && group.height <= viewportHeight ? group.top : top);
        setScrollTop(node.scrollTop);
      }
      setFlight(matchMedia("(prefers-reduced-motion: reduce)").matches ? null : { boxes, time: performance.now(), cards: !layout.pitch });
    } else if (old?.atEnd && !leavesEnd && layout.positions.length > old.layout.positions.length
      && layout.positions.at(-1).item.asset_id === old.layout.positions.at(-1).item.asset_id) {
      // New imports inserted above the last row. Stay at the end only if
      // the user was already there and the last photo hasn't changed, and
      // not where that would move the selected photo on screen.
      node.scrollTop = node.scrollHeight;
      setScrollTop(node.scrollTop);
    } else if (kept?.by) {
      node.scrollTop = Math.round(to); // a fraction may be cut off, each time up
      setScrollTop(node.scrollTop);
    }
    // PreviewImage mounts its img lazily, after this layout effect. Keep
    // the mounted cards and look up their images when zoom actually starts.
    const cards = layout.pitch ? null : new Map();
    if (cards && contentRef.current) {
      for (const card of contentRef.current.querySelectorAll("[data-gallery-item]")) {
        cards.set(card.dataset.assetId, card);
      }
    }
    const atEnd = node.scrollTop > 0 && node.scrollHeight - node.clientHeight - node.scrollTop < 1;
    previous.current = { size: thumbSize, pitch: layout.pitch, mode: displayMode, layout, items, place, cards, atEnd, scroll: node.scrollTop - headerHeight };
  }, [layout, items, place, thumbSize, displayMode, viewportHeight, selectedAssetId, headerHeight, scrollTop, containerRef, contentRef, setScrollTop]);

  useLayoutEffect(() => {
    if (!flight) return;
    const motions = [];
    if (flight.cards && contentRef.current) {
      for (const card of contentRef.current.querySelectorAll("[data-gallery-item]")) {
        const start = flight.boxes.get(card.dataset.assetId);
        if (!start) continue;
        const box = card.parentElement;
        const x = start.left - parseFloat(box.style.left);
        const y = start.top - parseFloat(box.style.top) + containerRef.current.scrollTop - headerHeight;
        const scaleX = start.width / parseFloat(card.style.width);
        const scaleY = start.height / (parseFloat(card.style.getPropertyValue("--img-h")) || card.offsetHeight);
        motions.push(box.animate([{ transform: 'translate(' + x + 'px,' + y + 'px) scale(' + scaleX + ',' + scaleY + ')' },
          { transform: "none" }], { duration: 220, easing: "ease-out" }));
      }
    }
    const done = setTimeout(() => setFlight(null), 240);
    return () => {
      clearTimeout(done);
      for (const motion of motions) motion.cancel();
    };
  }, [flight, contentRef, containerRef, headerHeight]);
  return flight;
}
