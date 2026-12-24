import { useLayoutEffect, useRef } from "react";
import { Z } from "../ui";

function ratingTarget(root) {
  const panel = root.querySelector('[data-inspector-variant="panel"]');
  const stars = panel?.querySelector('[data-testid="inspector-rating"]');
  if (!stars) return null;
  const rect = stars.getBoundingClientRect();
  const bounds = panel.getBoundingClientRect();
  if (!rect.width || !rect.height || rect.top < bounds.top || rect.bottom > bounds.bottom ||
      rect.left < bounds.left || rect.right > bounds.right) return null;
  return { rect, kind: "rating" };
}

// The selected photo is not necessarily on screen. Offer another visible
// photo without changing the selection or scrolling the user's gallery.
function photoTarget(scroll, layout) {
  const bounds = scroll.getBoundingClientRect();
  const top = bounds.top + parseFloat(getComputedStyle(scroll).paddingTop);
  const primary = scroll.dataset.primary;
  let best = null;
  let score = 0;
  function consider(id, left, y, width, height) {
    const from = Math.max(top, y);
    const visible = Math.min(bounds.bottom, y + height) - from;
    if (width <= 0 || height <= 0 || visible < Math.min(height, 24)) return;
    const rank = (id === primary ? 2 : 0) + Math.min(1, (visible + 1) / height);
    if (rank <= score) return;
    score = rank;
    best = { kind: "photo", rect: { left, top: from, width, height: visible } };
  }

  const sheet = scroll.querySelector('[data-testid="contact-sheet"]');
  if (sheet) {
    // The dense view paints all photos on one canvas. Its parent is the
    // shared origin used by gallery drawing and pointer hit tests.
    const origin = sheet.parentElement.getBoundingClientRect();
    for (const box of layout) {
      consider(box.assetId, origin.left + box.left, origin.top + box.top, box.width, box.height);
    }
  } else {
    for (const card of scroll.querySelectorAll("[data-gallery-item]")) {
      const box = card.firstElementChild.getBoundingClientRect();
      if (!box.width || !box.height) continue;
      // Match the selection outline in contain mode, without the letterbox.
      const ratio = Number(card.style.getPropertyValue("--ar")) || box.width / box.height;
      const width = Math.min(box.width, box.height * ratio);
      const height = Math.min(box.height, box.width / ratio);
      consider(card.dataset.assetId, box.left + (box.width - width) / 2, box.top + (box.height - height) / 2, width, height);
    }
  }
  return best;
}

export default function SampleTourSpotlight({ step, layout }) {
  const light = useRef(null);
  useLayoutEffect(() => {
    const node = light.current;
    const root = node.closest(".noise-overlay");
    let frame = 0;
    function place() {
      frame = 0;
      const scroll = root.querySelector('[data-testid="gallery-scroll"]');
      const target = scroll && ((step === "rate" && ratingTarget(root)) || photoTarget(scroll, layout));
      node.hidden = !target;
      if (!target) return;
      const { rect, kind } = target;
      const pad = kind === "rating" ? 8 : Math.min(4, rect.width / 8);
      node.dataset.target = kind;
      Object.assign(node.style, {
        left: rect.left - pad + "px", top: rect.top - pad + "px",
        width: rect.width + pad * 2 + "px", height: rect.height + pad * 2 + "px",
      });
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(place);
    }
    place();
    // Only observe while the tour is visible. A loaded or collapsed
    // inspector, virtualised cards and split-pane resizes all move targets.
    const resize = new ResizeObserver(schedule);
    for (const el of root.querySelectorAll('[data-testid="gallery-scroll"], [data-inspector-variant="panel"]')) resize.observe(el);
    const changes = new MutationObserver(schedule);
    changes.observe(root, { childList: true, subtree: true, attributeFilter: ["data-primary", "data-size"] });
    root.addEventListener("scroll", schedule, true);
    root.addEventListener("load", schedule, true);
    root.addEventListener("transitionend", schedule);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      changes.disconnect();
      root.removeEventListener("scroll", schedule, true);
      root.removeEventListener("load", schedule, true);
      root.removeEventListener("transitionend", schedule);
    };
  }, [step, layout]);

  return <div ref={light} aria-hidden="true" className="sample-tour-spotlight" data-tour-spotlight={step} style={{ zIndex: Z.tour }} />;
}
