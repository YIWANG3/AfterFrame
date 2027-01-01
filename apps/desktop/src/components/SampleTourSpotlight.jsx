import { useLayoutEffect, useRef } from "react";
import { Z } from "../ui";

// The chalk ring's own margin round the target, across and down, by step. The
// pictures (assets/onboarding/ring-*.webp) have RING_EDGE more round the line.
const RINGS = { view: [2, 2], rate: [17, 16], edit: [2, 2], search: [14, 8], collect: [8, 12], own: [7, 6] };
const RING_EDGE = 30;
// How far the light reaches round a control.
const CONTROL_PAD = { rate: 8, search: 2, collect: 5, own: 2 };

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

// A control that is where the user can see it: not in a folded sidebar, nor
// scrolled out of one.
function controlTarget(el) {
  const rect = el?.getBoundingClientRect();
  if (!rect?.width || !rect.height) return null;
  const at = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
  return at && (el.contains(at) || at.contains(el)) ? { rect, kind: "control" } : null;
}

const CONTROLS = {
  search: (root) => controlTarget(root.querySelector('[data-testid="search-box"]')),
  // Typing the new collection's name, the user needs to see the list.
  collect: (root) => (root.querySelector('[data-sidebar-folders] input') ? null
    : controlTarget(root.querySelector('[data-sidebar-section-toggle="folders"]')?.parentElement)),
  own: (root) => controlTarget(root.querySelector('[data-testid="library-switcher"]')),
};

// The selected photo is not necessarily on screen. Offer another visible
// photo without changing the selection or scrolling the user's gallery.
function photoTarget(scroll, layout) {
  const bounds = scroll.getBoundingClientRect();
  const top = bounds.top + parseFloat(getComputedStyle(scroll).paddingTop);
  const primary = scroll.dataset.primary;
  let best = null;
  let score = -1;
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
  const ring = useRef(null);
  useLayoutEffect(() => {
    const node = light.current;
    const root = node.closest(".noise-overlay");
    let frame = 0;
    function place() {
      frame = 0;
      const scroll = root.querySelector('[data-testid="gallery-scroll"]');
      const target = CONTROLS[step] ? CONTROLS[step](root)
        : scroll && ((step === "rate" && ratingTarget(root)) || photoTarget(scroll, layout));
      node.hidden = !target;
      if (!target) return;
      const { rect, kind } = target;
      const pad = kind === "photo" ? Math.min(4, rect.width / 8) : CONTROL_PAD[step];
      node.dataset.target = kind;
      Object.assign(node.style, {
        left: rect.left - pad + "px", top: rect.top - pad + "px",
        width: rect.width + pad * 2 + "px", height: rect.height + pad * 2 + "px",
      });
      // Round a photo it is a frame, also on the stars' step with no details open.
      const shape = kind === "photo" && step === "rate" ? "view" : step;
      const [x, y] = RINGS[shape].map((margin) => margin + RING_EDGE - pad);
      ring.current.dataset.ring = shape;
      Object.assign(ring.current.style, { inset: `${-y}px ${-x}px` });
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

  return (
    <div ref={light} aria-hidden="true" className="sample-tour-spotlight" data-tour-spotlight={step} style={{ zIndex: Z.tour }}>
      <div key={step} ref={ring} className="sample-tour-ring" />
    </div>
  );
}
