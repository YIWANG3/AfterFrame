// The photos on screen, held still while others are on their way: switching
// libraries empties the grid for a moment, and this keeps the old picture up
// until the new one is in, then fades it out over it. A copy of what is drawn,
// so nothing in it can be pressed or found.
const FADE_MS = 200;
// A library that takes longer shows its own loading instead.
const HOLD_MS = 4000;

export function holdGallery() {
  const gallery = document.querySelector('[data-testid="gallery-scroll"]');
  const frame = gallery?.parentElement;
  if (!frame) return () => {};
  const ghost = gallery.cloneNode(true);
  // What index.css gives the grid and its cards by the names taken off below.
  const drawn = [gallery, ...gallery.querySelectorAll("[data-gallery-item] > .rounded-md")];
  const copies = [ghost, ...ghost.querySelectorAll("[data-gallery-item] > .rounded-md")];
  const styles = drawn.map((node) => {
    const { padding, borderRadius, backgroundColor } = getComputedStyle(node);
    return { padding, borderRadius, backgroundColor };
  });
  copies.forEach((node, index) => Object.assign(node.style, styles[index]));
  for (const node of [ghost, ...ghost.querySelectorAll("*")]) {
    for (const name of ["data-testid", "data-gallery-item", "data-asset-id", "id"]) node.removeAttribute(name);
  }
  ghost.setAttribute("aria-hidden", "true");
  ghost.inert = true;
  const box = gallery.getBoundingClientRect();
  Object.assign(ghost.style, {
    position: "absolute", zIndex: "1", pointerEvents: "none", overflow: "hidden",
    left: `${gallery.offsetLeft}px`, top: `${gallery.offsetTop}px`, width: `${box.width}px`, height: `${box.height}px`,
  });
  const { position } = frame.style;
  if (getComputedStyle(frame).position === "static") frame.style.position = "relative";
  frame.append(ghost);
  ghost.scrollTop = gallery.scrollTop;
  let done = false;
  const release = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    const gone = () => { ghost.remove(); frame.style.position = position; };
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return void gone();
    const fade = ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FADE_MS, easing: "ease-out", fill: "forwards" });
    fade.onfinish = gone;
    fade.oncancel = gone;
  };
  const timer = setTimeout(release, HOLD_MS);
  // The new photos are in the page two frames after their rows are.
  return () => requestAnimationFrame(() => requestAnimationFrame(release));
}
