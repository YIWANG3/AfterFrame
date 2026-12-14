// Draw a camera mockup: the display black, the photo played back on it, the
// glass's reflection when asked for, then the camera on top (its picture has
// the display punched out). The background goes down first, by the caller:
// composeArtboard, for the editor's preview, the export, the template
// thumbnails and the agent's apply_frame.

import { mockupLayout, mockupOutputScale } from "./mockupLayout";
export { mockupHidesPhoto } from "./mockupLayout";
import { loadMockupImage, mockupById, mockupOfMaker, resolveMockupSpec } from "../mockups";

/** A template (built-in or the user's) with its camera mockup settled for a
 *  photo pw×ph ("auto" → the photo's own camera); the template itself when it
 *  has none. On a camera not of the photo's maker (a phone's photo on the
 *  generic camera, another brand picked by hand) a built-in's signature leaves
 *  the device's name out, so it doesn't name one camera under another. */
export function withMockupFor(template, exif, pw, ph) {
  if (!template?.canvas?.mockup) return template;
  const mockup = resolveMockupSpec(template.canvas.mockup, exif, pw, ph);
  const ready = { ...template, canvas: { ...template.canvas, mockup } };
  if (Array.isArray(template.elements) && mockup && !mockupOfMaker(mockup.id, exif)) {
    ready.elements = template.elements.filter((el) => !(el.type === "text" && String(el.content || "").includes("{camera_model}")));
  }
  return ready;
}

/** withMockupFor, with the camera's picture loaded so a render can draw it. */
export async function prepareMockup(template, exif, pw, ph) {
  const ready = withMockupFor(template, exif, pw, ph);
  const id = ready?.canvas?.mockup?.id;
  if (id) await loadMockupImage(id);
  return ready;
}

/** The photo to compose around a template's camera: brought down so the
 *  camera's picture is not blown up past MOCKUP_MAX_UPSCALE (a big photo
 *  plays back at the camera's resolution). The photo itself otherwise. */
export function photoForMockup(template, photo) {
  const spec = template?.canvas?.mockup;
  const asset = spec ? mockupById(spec.id) : null;
  if (!asset) return photo;
  const pw = photo.naturalWidth || photo.width, ph = photo.naturalHeight || photo.height;
  const s = mockupOutputScale(asset, spec, pw, ph);
  if (s >= 1) return photo;
  const small = document.createElement("canvas");
  small.width = Math.max(1, Math.round(pw * s));
  small.height = Math.max(1, Math.round(ph * s));
  const ctx = small.getContext("2d");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(photo, 0, 0, small.width, small.height);
  return small;
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  if (rad > 0 && typeof ctx.roundRect === "function") ctx.roundRect(x, y, w, h, rad);
  else ctx.rect(x, y, w, h);
}

// A soft sheen across the glass: bright at the top left, gone past a clean
// diagonal edge, the way a window reflects on a camera's display.
function drawReflection(ctx, s) {
  const g = ctx.createLinearGradient(s.x, s.y, s.x + s.width, s.y + s.height);
  g.addColorStop(0, "rgba(255,255,255,0.16)");
  g.addColorStop(0.44, "rgba(255,255,255,0.05)");
  g.addColorStop(0.44, "rgba(255,255,255,0)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(s.x, s.y, s.width, s.height);
}

/**
 * In a stack the photo itself is drawn by the caller, as without a camera.
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} o
 * @param {object} o.asset        the camera (mockups.json entry)
 * @param {object} o.spec         canvas.mockup with its camera settled
 * @param {object} o.contentRect  where the photo goes, ctx px: { x, y, width, height }
 * @param {CanvasImageSource} o.photo
 * @param {object|null} [o.photoRect]  the part of `photo` that is the photo, its px; all of
 *   it where not given
 * @param {HTMLImageElement|null} o.image  the camera's picture; null while it
 *   loads (the display and the photo are drawn, the camera is not)
 */
export function drawMockup(ctx, { asset, spec, contentRect, photo, photoRect = null, image }) {
  const L = mockupLayout(asset, spec, contentRect);
  const s = L.screen;
  // Black and photo reach a hair under the camera's edge, so nothing behind
  // shows through the soft rim of the punched-out display.
  const bleed = Math.max(1, 1.5 * L.k);
  ctx.save();
  // The display black to its square edge (the punched-out hole is square);
  // the photo and the glass's sheen cut to its corners.
  ctx.fillStyle = "#000";
  ctx.fillRect(s.x - bleed, s.y - bleed, s.width + 2 * bleed, s.height + 2 * bleed);
  roundRectPath(ctx, s.x - bleed, s.y - bleed, s.width + 2 * bleed, s.height + 2 * bleed, s.radius ? s.radius + bleed : 0);
  ctx.clip();
  const r = photoRect ?? { x: 0, y: 0, width: photo.width || photo.naturalWidth, height: photo.height || photo.naturalHeight };
  const p = L.photo;
  ctx.drawImage(photo, r.x, r.y, r.width, r.height, p.x, p.y, p.width, p.height);
  if (spec.reflection) drawReflection(ctx, s);
  ctx.restore();

  if (!image) return;
  const c = L.camera;
  const w = asset.size[0] * L.k, h = asset.size[1] * L.k;
  ctx.save();
  ctx.translate(c.x + c.width / 2, c.y + c.height / 2);
  if (L.rotation) ctx.rotate((L.rotation * Math.PI) / 180);
  // The camera's exposure: product shots come lighter or darker than one
  // another; ±100 is a stop either way. The photo is left as it is.
  const stops = (spec.exposure || 0) / 100;
  if (stops) ctx.filter = `brightness(${Math.pow(2, stops).toFixed(4)})`;
  ctx.drawImage(image, -w / 2, -h / 2, w, h);
  ctx.restore();
}
