// Pure math for placing the source image inside the editor viewport:
// where the image rect lives, how to fit it to the stage, how to clamp
// pan/zoom so the crop frame stays fully covered.

import { clamp, steady } from "../../utils/math";
import { mockupById } from "./mockups";
import { mockupBodyPad } from "./render/mockupLayout";
import { scaledSizes } from "./layerSizeFields";

export const PANEL_WIDTH = 320;
export const PANEL_GAP = 24;
export const CANVAS_SIDE_PADDING = 48;
export const MIN_IMAGE_ZOOM = 0.72;
export const MAX_IMAGE_ZOOM = 20;

export function getStageBounds(viewportSize) {
  return {
    width: Math.max(200, viewportSize.width - PANEL_WIDTH - PANEL_GAP - CANVAS_SIDE_PADDING * 2),
    height: Math.max(200, viewportSize.height - 140),
  };
}

// Single source of truth for "is a canvas margin active" — save, crop and
// viewport code all key off the same predicate.
export function hasPad(pad) {
  return !!(pad && (pad.top || pad.right || pad.bottom || pad.left));
}

// Canvas ratios the frame can be set to (null = the photo's own shape).
export const CANVAS_ASPECTS = ["1:1", "4:5", "3:4", "9:16"];

export function aspectRatioOf(aspect) {
  const m = typeof aspect === "string" && aspect.match(/^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/);
  if (!m) return null;
  const w = Number(m[1]), h = Number(m[2]);
  return w > 0 && h > 0 ? w / h : null;
}

export function padEquals(a, b) {
  const pa = { top: 0, right: 0, bottom: 0, left: 0, ...(a || {}) };
  const pb = { top: 0, right: 0, bottom: 0, left: 0, ...(b || {}) };
  return pa.top === pb.top && pa.right === pb.right && pa.bottom === pb.bottom && pa.left === pb.left;
}

// Margins and ratio: what changes the framed canvas's shape (and so the fit).
export function canvasShapeEquals(a, b) {
  const m = (c) => (c?.mockup ? `${c.mockup.id}|${c.mockup.fit}|${c.mockup.rotation}|${c.mockup.layout}` : null);
  return padEquals(a?.pad, b?.pad) && (a?.aspect ?? null) === (b?.aspect ?? null) && m(a) === m(b);
}

// The camera of canvas.mockup, when there is one to draw.
export function canvasMockupAsset(canvas) {
  return canvas?.mockup ? mockupById(canvas.mockup.id) : null;
}

// Is the photo inside a larger output canvas — margins, a ratio to fill, or a
// camera around it?
export function canvasActive(canvas) {
  return hasPad(canvas?.pad) || aspectRatioOf(canvas?.aspect) != null || !!canvasMockupAsset(canvas);
}

// The margins actually laid out around content of contentW×contentH: the
// user's own, out from the camera's body when the photo plays back on a camera
// mockup, widened evenly on the narrow axis until the output has the canvas's
// ratio. The camera and a ratio are extra margin, so every consumer of pad
// (preview, layer basis, export) gets them by resolving here.
export function resolveCanvasPad(canvas, contentW, contentH) {
  const p = { top: 0, right: 0, bottom: 0, left: 0, ...(canvas?.pad || {}) };
  const asset = canvasMockupAsset(canvas);
  if (asset && contentW > 0 && contentH > 0) {
    const s = Math.min(contentW, contentH);
    const body = mockupBodyPad(asset, canvas.mockup, contentW, contentH);
    for (const edge of ["top", "right", "bottom", "left"]) p[edge] += body[edge] / s;
  }
  const ratio = aspectRatioOf(canvas?.aspect);
  if (!ratio || !(contentW > 0) || !(contentH > 0)) return p;
  // Content within a pixel of the ratio each way has it: the difference is the
  // rounding of a crop to whole pixels (a square crop of a 6000×4000 photo is
  // 4001×4000), and half a pixel of margin would be a pale line along two edges
  // of the file. Inside margins no edge of the photo is the output's.
  if (!hasPad(p) && Math.abs(contentW - ratio * contentH) <= 1 + ratio) return p;
  const s = Math.min(contentW, contentH);
  const W = contentW + (p.left + p.right) * s;
  const H = contentH + (p.top + p.bottom) * s;
  if (W / H < ratio - 1e-6) {
    const extra = (ratio * H - W) / 2 / s;
    return { ...p, left: p.left + extra, right: p.right + extra };
  }
  if (W / H > ratio + 1e-6) {
    const extra = (W / ratio - H) / 2 / s;
    return { ...p, top: p.top + extra, bottom: p.bottom + extra };
  }
  return p;
}

// resolveCanvasPad for the editor's preview content (the crop of the
// transformed preview).
export function effectiveCanvasPad(canvas, transformedPreview, crop) {
  if (!transformedPreview) return { top: 0, right: 0, bottom: 0, left: 0, ...(canvas?.pad || {}) };
  const c = getContentDims(transformedPreview, crop);
  return resolveCanvasPad(canvas, c.width, c.height);
}

// The crop rect as fractions of the photo. Derived from the PAD-FREE geometry
// (cropRect / zoom / offsets all live in crop space), so it stays stable when a
// canvas margin is added or removed. Without an angle the box lies inside the
// photo and the clamp takes off float noise. With one, what lies inside is the
// turned box (cropExtentForAngle); the upright one may reach past the photo,
// and clamped, a long crop would be saved short, or moved.
export function getNormalizedCrop(state, imageRect) {
  const cropRect = state?.cropRect;
  if (!cropRect || !imageRect) return null;
  const x = (cropRect.x - imageRect.x) / imageRect.width;
  const y = (cropRect.y - imageRect.y) / imageRect.height;
  const width = cropRect.width / imageRect.width;
  const height = cropRect.height / imageRect.height;
  if (state.freeAngle) return { x, y, width, height };
  return { x: clamp(x, 0, 1), y: clamp(y, 0, 1), width: clamp(width, 0, 1), height: clamp(height, 0, 1) };
}

// Is the output of two states of the same shape? Of its shape, not of its size on
// the stage: the crop box counts by how much of the photo it takes, as the wheel
// scales box and photo alike (so the view that fits one need not fit the other:
// viewAfterStep in state/editorView.js). To half a percent: every notch of the
// wheel moves a straightened photo's by 0.2 to 0.3. And not by where on the photo
// it is: the box stays in the middle of the stage.
export function outputShapeEquals(a, b) {
  if (!canvasShapeEquals(a?.canvas, b?.canvas)) return false;
  if (Math.abs((a?.quarterTurns || 0) % 2) !== Math.abs((b?.quarterTurns || 0) % 2)) return false;
  if (!a?.cropRect || !b?.cropRect) return !a?.cropRect === !b?.cropRect;
  return ["width", "height"].every((side) => {
    const [from, to] = [a, b].map((s) => s.cropRect[side] / s.imageZoom);
    return Math.abs(from - to) <= 0.005 * Math.max(from, to);
  });
}

// The CONTENT the border wraps: the crop sub-rect when a crop is active, else
// the full photo. Rounded the same way the save path rounds its export rect
// (renderContent.contentRect) so preview fractions and saved pixels share one basis,
// and the same all through a zoom (steady), as the cut the preview shows is.
export function getContentDims(transformedPreview, crop) {
  const w = transformedPreview.width;
  const h = transformedPreview.height;
  if (!crop) return { width: w, height: h };
  return {
    width: Math.max(1, Math.round(steady(crop.width * w))),
    height: Math.max(1, Math.round(steady(crop.height * h))),
  };
}

// Output canvas = the content (cropped photo) expanded by `pad` margins
// (fractions of the content's SHORT edge). No margins: the content itself.
export function getOutputDimensions(transformedPreview, pad, crop) {
  const p = { top: 0, right: 0, bottom: 0, left: 0, ...(pad || {}) };
  const c = getContentDims(transformedPreview, crop);
  const short = Math.min(c.width, c.height);
  return {
    width: Math.round(c.width + (p.left + p.right) * short),
    height: Math.round(c.height + (p.top + p.bottom) * short),
  };
}

// Where the WHOLE photo is fitted into the stage: the crop tool's workspace,
// which neither the crop nor the margins move.
export function getBasePlacement(viewportSize, transformedPreview) {
  if (!transformedPreview) return null;
  const stage = getStageBounds(viewportSize);
  const fitScale = Math.min(
    stage.width / transformedPreview.width,
    stage.height / transformedPreview.height,
  ) * 0.94;
  const centerX = CANVAS_SIDE_PADDING + stage.width / 2 - 26;
  const centerY = viewportSize.height / 2 - 30;
  return { fitScale, centerX, centerY };
}

// The composed OUTPUT view (Text, Frame, LUT): where the output canvas (content
// + margins), the content window (crop region) and the full photo land on
// screen. The content window is the live cropRect and photoRect the live
// imageRect, so wheel zoom/pan remains visible inside the output. Without
// margins the output is the content window.
export function getOutputView(state, transformedPreview, crop, imageRect) {
  if (!state || !transformedPreview || !imageRect) return null;
  const contentRect = state.cropRect || (
    crop
      ? {
          x: imageRect.x + crop.x * imageRect.width,
          y: imageRect.y + crop.y * imageRect.height,
          width: crop.width * imageRect.width,
          height: crop.height * imageRect.height,
        }
      : imageRect
  );
  const pad = effectiveCanvasPad(state.canvas, transformedPreview, crop);
  const short = Math.min(contentRect.width, contentRect.height);
  const rect = {
    x: contentRect.x - (pad.left || 0) * short,
    y: contentRect.y - (pad.top || 0) * short,
    width: contentRect.width + ((pad.left || 0) + (pad.right || 0)) * short,
    height: contentRect.height + ((pad.top || 0) + (pad.bottom || 0)) * short,
  };
  return { rect, contentRect, photoRect: imageRect };
}

export const IDENTITY_VIEW_TRANSFORM = { scale: 1, x: 0, y: 0 };

function transformRect(rect, transform) {
  const t = transform || IDENTITY_VIEW_TRANSFORM;
  return {
    x: rect.x * t.scale + t.x,
    y: rect.y * t.scale + t.y,
    width: rect.width * t.scale,
    height: rect.height * t.scale,
  };
}

export function transformOutputView(outputView, transform) {
  if (!outputView) return null;
  return {
    rect: transformRect(outputView.rect, transform),
    contentRect: transformRect(outputView.contentRect, transform),
    photoRect: transformRect(outputView.photoRect, transform),
  };
}

// Fit and center the composed output canvas in the editor stage: a small crop
// is shown as large as a whole photo, and a whole photo where its placement puts
// it (the identity, to the bit). This is a SCREEN-ONLY transform: it deliberately
// does not mutate crop/image geometry, so dragging or fitting the canvas cannot
// affect save/export semantics.
export function fitViewTransformToStage(outputRect, viewportSize, placement) {
  if (!outputRect || !viewportSize || !placement) return IDENTITY_VIEW_TRANSFORM;
  const stage = getStageBounds(viewportSize);
  const maxW = stage.width * 0.94;
  const maxH = stage.height * 0.94;
  const scale = Math.min(maxW / outputRect.width, maxH / outputRect.height);
  const x = placement.centerX - (outputRect.x + outputRect.width / 2) * scale;
  const y = placement.centerY - (outputRect.y + outputRect.height / 2) * scale;
  // Rounding: not a transform.
  if (Math.abs(scale - 1) < 1e-9 && Math.abs(x) < 1e-6 && Math.abs(y) < 1e-6) return IDENTITY_VIEW_TRANSFORM;
  return { scale, x, y };
}

// The photo turns under the axis-aligned crop box about the box's centre, so
// the box, seen from the photo, is a rectangle rotated by -angle. Its bounding
// box (same centre) is what must stay inside the photo — otherwise a corner of
// the crop pokes past the photo's edge and exports transparent. Angle 0 → the
// box itself.
export function cropExtentForAngle(cropRect, freeAngle = 0) {
  if (!cropRect) return null;
  if (!freeAngle) return cropRect;
  const rad = (freeAngle * Math.PI) / 180;
  const c = Math.abs(Math.cos(rad));
  const s = Math.abs(Math.sin(rad));
  // +2px: with the extent touching the photo edge exactly, the two touching
  // corners sample half-outside and export a transparent pixel or two.
  const width = cropRect.width * c + cropRect.height * s + 2;
  const height = cropRect.width * s + cropRect.height * c + 2;
  return {
    x: cropRect.x + cropRect.width / 2 - width / 2,
    y: cropRect.y + cropRect.height / 2 - height / 2,
    width,
    height,
  };
}

export function getMinZoomForCrop(cropRect, transformedPreview, placement, freeAngle = 0) {
  if (!cropRect || !transformedPreview || !placement) return 0;
  const extent = cropExtentForAngle(cropRect, freeAngle);
  return Math.max(
    extent.width / (transformedPreview.width * placement.fitScale),
    extent.height / (transformedPreview.height * placement.fitScale),
  );
}

// A text/sticker layer's shown x/y is a fraction of the CURRENT output basis:
// the cropped content plus its margins, if any. When the crop or the pad changes,
// that basis moves — so a layer pinned at "photo center" would visually jump.
// These two converters go through a stable full-photo-fraction space so we can
// re-express a layer's position in the new basis while keeping it fixed relative
// to the photo.
function contentGeom(transformedPreview, crop, pad) {
  const p = { top: 0, right: 0, bottom: 0, left: 0, ...(pad || {}) };
  const fullW = transformedPreview.width;
  const fullH = transformedPreview.height;
  const contentW = crop ? crop.width * fullW : fullW;
  const contentH = crop ? crop.height * fullH : fullH;
  const cropX = crop ? crop.x * fullW : 0;
  const cropY = crop ? crop.y * fullH : 0;
  const short = Math.min(contentW, contentH);
  const outW = contentW + (p.left + p.right) * short;
  const outH = contentH + (p.top + p.bottom) * short;
  return { fullW, fullH, cropX, cropY, ox: p.left * short, oy: p.top * short, outW, outH };
}

// Layer output-fraction → full-photo fraction.
function layerFractionToPhoto(fx, fy, transformedPreview, crop, pad) {
  const g = contentGeom(transformedPreview, crop, pad);
  return { px: (g.cropX + fx * g.outW - g.ox) / g.fullW, py: (g.cropY + fy * g.outH - g.oy) / g.fullH };
}

// Full-photo fraction → layer output-fraction.
function photoToLayerFraction(px, py, transformedPreview, crop, pad) {
  const g = contentGeom(transformedPreview, crop, pad);
  return { fx: (px * g.fullW - g.cropX + g.ox) / g.outW, fy: (py * g.fullH - g.cropY + g.oy) / g.outH };
}

// The pixel width a layer's size fields are relative to. Font size, stroke,
// shadow and glow (rendered at width/1920, layerSizeFields) and sticker scale
// (a width fraction) are all expressed against the CURRENT output basis: the
// cropped content plus its margins, if any. So when the basis changes, sizes
// must be rescaled by oldBasisW/newBasisW to stay visually fixed.
function basisWidth(transformedPreview, crop, pad) {
  return contentGeom(transformedPreview, crop, pad).outW;
}

// Every size field is basis-width relative (mirrors saveImage's `k` rescale).
function rescaleLayerSize(layer, k) {
  return k === 1 ? layer : { ...layer, ...scaledSizes(layer, k) };
}

// Two bases that cover the same part of the photo.
function sameBasis(transformedPreview, from, to) {
  return [0, 1].every((f) => {
    const a = layerFractionToPhoto(f, f, transformedPreview, from.crop, from.pad || {});
    const b = layerFractionToPhoto(f, f, transformedPreview, to.crop, to.pad || {});
    return Math.abs(a.px - b.px) < 1e-9 && Math.abs(a.py - b.py) < 1e-9;
  });
}

// Re-express each layer from one output basis into another, keeping it visually
// fixed relative to the (cropped) photo. `from`/`to` are { crop, pad } — position
// goes through full-photo-fraction space and size fields are rescaled by the
// basis-width ratio. Handles pad changes AND crop changes (both move the basis).
// Returns the same array when the basis is unchanged.
function convertLayersBasis(layers, transformedPreview, from, to) {
  if (!transformedPreview || !layers?.length) return layers;
  if (sameBasis(transformedPreview, from, to)) return layers;
  const fromW = basisWidth(transformedPreview, from.crop, from.pad || {});
  const toW = basisWidth(transformedPreview, to.crop, to.pad || {});
  const k = fromW > 0 ? fromW / toW : 1;
  return layers.map((l) => {
    // Overlays always resolve against the current photo content rect. They do
    // not own a positional basis and therefore need no crop/pad conversion.
    if (l.type === "overlay") return { ...l };
    const p = layerFractionToPhoto(l.x, l.y, transformedPreview, from.crop, from.pad || {});
    const n = photoToLayerFraction(p.px, p.py, transformedPreview, to.crop, to.pad || {});
    return { ...rescaleLayerSize(l, k), x: n.fx, y: n.fy };
  });
}

// Layers are STORED in a basis-independent coordinate system: positions as
// full-photo fractions, sizes as full-photo-relative values (i.e. the basis of
// the whole photo without margins). Nothing in storage moves when the pad or crop changes, so
// undo/redo just restore data and rendering derives the on-screen coordinates
// fresh — no imperative remap, no drift. These two converters are that
// derivation boundary; STORAGE ⇄ the current output/display basis.
const STORAGE_BASIS = { crop: null, pad: null };

// How many times its stored size a layer's size is in the display basis (the
// panels' numbers): 2 in a crop half as wide as the photo.
export function displayScale(transformedPreview, crop, pad) {
  if (!transformedPreview) return 1;
  return basisWidth(transformedPreview, STORAGE_BASIS.crop, STORAGE_BASIS.pad) / basisWidth(transformedPreview, crop, pad);
}

// STORAGE (full-photo) → the live display basis (the output: the crop, plus the
// margins). For TextCanvas / TextPanel.
export function layersToDisplay(layers, transformedPreview, crop, pad) {
  return convertLayersBasis(layers, transformedPreview, STORAGE_BASIS, { crop, pad });
}

// The display basis → STORAGE. Edits go through foldDisplayEdits.
export function layersFromDisplay(layers, transformedPreview, crop, pad) {
  return convertLayersBasis(layers, transformedPreview, { crop, pad }, STORAGE_BASIS);
}

// Display layers the user edited → STORAGE. `shown` are the display layers the
// edit started from, `stored` the ones they stand for, `convert` the display →
// storage conversion. Only the fields that differ from `shown` are converted;
// the rest stay exactly as stored. Converting there and back is off in the last
// bit, and history compares layers exactly: a whole layer taken back made a
// step (and cut the redo) out of an edit that changed nothing.
export function foldDisplayEdits(next, shown, stored, convert) {
  const shownById = new Map(shown.map((l) => [l.id, l]));
  const storedById = new Map(stored.map((l) => [l.id, l]));
  return next.map((layer) => {
    const was = shownById.get(layer.id);
    const kept = storedById.get(layer.id);
    if (kept && layer === was) return kept;
    const [converted] = convert([layer]);
    if (!kept || !was) return converted; // a new layer
    const folded = { ...kept };
    for (const key of Object.keys(layer)) if (layer[key] !== was[key]) folded[key] = converted[key];
    for (const key of Object.keys(was)) if (!(key in layer)) delete folded[key];
    return folded;
  });
}

// The photo rect in CROP SPACE (pad-free): the basis for the crop overlay,
// pan/zoom clamping and normalized-crop derivation. Canvas margins never move
// this rect — the composed view is getOutputView's job.
export function getImageRect(state, transformedPreview, placement) {
  if (!state || !transformedPreview || !placement) return null;
  const zoom = state.imageZoom;
  const s = placement.fitScale * zoom;
  const width = transformedPreview.width * s;
  const height = transformedPreview.height * s;
  return {
    x: placement.centerX - width / 2 + state.imageOffsetX,
    y: placement.centerY - height / 2 + state.imageOffsetY,
    width,
    height,
  };
}

export function clampImagePlacement(state, transformedPreview, placement) {
  if (!state.cropRect || !transformedPreview || !placement) return state;
  const minZoom = getMinZoomForCrop(state.cropRect, transformedPreview, placement, state.freeAngle);
  const imageZoom = clamp(state.imageZoom, minZoom, MAX_IMAGE_ZOOM);
  const width = transformedPreview.width * placement.fitScale * imageZoom;
  const height = transformedPreview.height * placement.fitScale * imageZoom;
  // Clamp the photo's offset against the rotated box's extent, not the box.
  const box = cropExtentForAngle(state.cropRect, state.freeAngle);
  const minOffsetX = box.x + box.width - (placement.centerX + width / 2);
  const maxOffsetX = box.x - (placement.centerX - width / 2);
  const minOffsetY = box.y + box.height - (placement.centerY + height / 2);
  const maxOffsetY = box.y - (placement.centerY - height / 2);
  return {
    ...state,
    imageZoom,
    imageOffsetX: clamp(state.imageOffsetX, minOffsetX, maxOffsetX),
    imageOffsetY: clamp(state.imageOffsetY, minOffsetY, maxOffsetY),
  };
}
