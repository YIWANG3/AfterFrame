// All positions are CSS pixels in the viewport. Move the whole stack of
// preview, original and GPU layers together. A cover thumbnail crops the
// image, a contain thumbnail leaves space. Neither stretches the photo.
export function cardFrame(stage, photo, card, fit, radius, zoom = 1) {
  if (![stage, photo, card].every(({ width, height }) => width > 0 && height > 0)) return null;
  const ratio = fit === "contain" ? Math.min : Math.max;
  const scale = ratio(card.width / photo.width, card.height / photo.height);
  const x = photo.left - stage.left + photo.width / 2;
  const y = photo.top - stage.top + photo.height / 2;
  const dx = card.left - stage.left + card.width / 2 - x * scale;
  const dy = card.top - stage.top + card.height / 2 - y * scale;
  // Clip in the stack's unscaled coordinates, before applying the transform.
  const w = Math.min(photo.width, card.width / scale);
  const h = Math.min(photo.height, card.height / scale);
  const inset = (width, height, r) => {
    const edges = [y - height / 2, stage.width - x - width / 2, stage.height - y - height / 2, x - width / 2];
    return `inset(${edges.map((n) => n / zoom + "px").join(" ")} round ${r}px)`;
  };
  return [
    { transform: `translate(${dx / zoom}px, ${dy / zoom}px) scale(${scale})`, clipPath: inset(w, h, radius / scale) },
    { transform: "translate(0px, 0px) scale(1)", clipPath: inset(photo.width, photo.height, 0) },
  ];
}

export function galleryFrames(stack, image, id) {
  if (!stack || !image?.naturalWidth || image.style.visibility !== "visible") return null;
  // The inspector also has asset IDs. Only a painted card in the gallery
  // may be a destination. Never scroll the grid to manufacture one.
  const card = document.querySelector(`[data-gallery-item][data-asset-id="${CSS.escape(id)}"]`);
  const scroll = card?.closest('[data-testid="gallery-scroll"]');
  const frame = card?.firstElementChild;
  const thumb = frame?.querySelector("img");
  if (!scroll || !thumb?.naturalWidth) return null;
  const rect = frame.getBoundingClientRect();
  const bounds = scroll.getBoundingClientRect();
  // Web UI scaling uses CSS zoom. DOMRects include it, local transforms,
  // clips, radii and computed padding do not. Electron uses page zoom.
  const zoom = stack.currentCSSZoom || Number(document.documentElement.style.zoom) || 1;
  const top = bounds.top + parseFloat(getComputedStyle(scroll).paddingTop) * zoom;
  if (rect.top < Math.max(0, top) - 1 || rect.bottom > Math.min(innerHeight, bounds.bottom) + 1 ||
      rect.left < Math.max(0, bounds.left) - 1 || rect.right > Math.min(innerWidth, bounds.right) + 1) return null;
  return cardFrame(stack.getBoundingClientRect(), image.getBoundingClientRect(), rect,
    getComputedStyle(thumb).objectFit, parseFloat(getComputedStyle(frame).borderTopLeftRadius), zoom);
}
