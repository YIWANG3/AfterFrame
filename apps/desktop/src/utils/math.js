// Zero-dependency numeric helpers. The pure geometry modules under
// components/editor import from here; utils/format.js (which pulls in the api
// client) re-exports them for the components that already import it.

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

// A length in pixels, to the thousandth. A crop moved and moved back is where it was
// but for float noise, 1e-12 of a pixel. Many begin or end on half a pixel (a square of
// a 3:2 preview, 2200×1467, begins at 366.5), where that much decides which whole pixel
// it is: rounded from this, it doesn't.
export const steady = (v) => Math.round(v * 1000) / 1000;

// Two digits, for dates and numbered file names: 7 → "07".
export const pad2 = (n) => String(n).padStart(2, "0");
