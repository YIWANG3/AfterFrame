// What the editor shows of the edit by what the right card is at, and how it is put on the
// stage. The view is never part of the edit: nothing here is saved or undone.

import {
  canvasActive, CANVAS_SIDE_PADDING, fitViewTransformToStage, getImageRect, getOutputView,
  getStageBounds, IDENTITY_VIEW_TRANSFORM, MAX_IMAGE_ZOOM, transformOutputView,
} from "../imageMath";
import { clamp } from "../../../utils/math";
import { sameOutputShape } from "../doc/canvasCommands";
import { screenCrop } from "./cropGestures";

/**
 * Where the split tool shows the artboard: all of it, as the artboard view fits it (the
 * stage's 94%, about the placement's centre, fitViewTransformToStage), so that one comes
 * from Properties with the view fitted sees it where it was. Null without a size or a stage.
 * @param {object} board  the artboard's { w, h }, in any unit
 */
export function splitBoxOf(board, viewportSize, placement) {
  if (!(board?.w > 0 && board?.h > 0) || !viewportSize || !placement) return null;
  const stage = getStageBounds(viewportSize);
  const scale = Math.min((stage.width * 0.94) / board.w, (stage.height * 0.94) / board.h);
  if (!(scale > 0)) return null;
  const width = board.w * scale;
  const height = board.h * scale;
  return { x: placement.centerX - width / 2, y: placement.centerY - height / 2, width, height };
}

/**
 * The photo on the split tool's `box` (splitBoxOf), where the layout puts it on the
 * artboard: what its placeholder is drawn on while the picture of the artboard is drawn.
 * The whole box where the layout has no photo's.
 * @param {object} layout  doc/layout.js's: its `size`, and its photo's `box`, in R
 */
export function splitPhotoRectOf(layout, box) {
  const photo = layout?.photo?.box;
  if (!box || !photo || !(layout.size?.w > 0 && layout.size?.h > 0)) return box;
  const kx = box.width / layout.size.w;
  const ky = box.height / layout.size.h;
  return { x: box.x + photo.x * kx, y: box.y + photo.y * ky, width: photo.w * kx, height: photo.h * ky };
}

/**
 * What the stage shows, for the right card's `mode` and the `page` open in Properties
 * (state/useRightCard.js):
 *   workspace  the whole photo under the crop box (Crop)
 *   split      the whole artboard, still, under the split region (splitBoxOf)
 *   browse     the whole photo, to pick from (Cut Out Subject, AI Repaint)
 *   artboard   the output: the cropped photo in its margins, if it has any (Properties, and
 *              the rest of its pages)
 */
export function viewKind({ mode, page }) {
  if (mode === "crop") return "workspace";
  if (mode === "split") return "split";
  return page === "cutout" || page === "repaint" ? "browse" : "artboard";
}

// The kind that shows what is saved, the photo through a window as large as the
// crop; the view transform moves and scales it on the stage.
export function isWindowView(kind) {
  return kind === "artboard";
}

// The kinds the view transform moves: there a drag on the picture, one with Space
// held and a sideways wheel move the view, never what is saved. In `workspace` they
// move the photo under the crop box; `split` stands still.
export function movesView(kind) {
  return isWindowView(kind) || kind === "browse";
}

// Whether the frame is drawn, and the photo in it: its background, the photo's
// corners and shadow, the camera. A photo style kept from when there were margins
// is not drawn without them, as it is not saved.
export function showsFrame(kind, canvas) {
  return kind === "artboard" && canvasActive(canvas);
}

// The zoom of the crop tool's view, as the kind goes by it. The output has none but
// the view transform's, so it stays as large on screen whatever an undo makes of this
// one; the whole photo is as the crop tool has it.
export function zoomFor(kind, cropZoom) {
  return isWindowView(kind) ? 1 : cropZoom;
}

// The edit on the stage at that zoom, before the view transform: the crop box, the
// photo under it, and the two in their margins (imageMath.getOutputView). `crop`, `angle`: the
// photo's geometry's; `pad`: the margins the document is laid out with (doc/layout.js);
// without it there are none.
export function placeEdit({ crop, angle, pad = null }, zoom, preview, placement) {
  const px = screenCrop({ crop, zoom, angle }, preview, placement);
  const on = { cropRect: px.cropRect, imageRect: getImageRect(px, preview, placement) };
  return { ...on, outputView: getOutputView(pad, on) };
}

// The output view as the kind shows it, before the view transform; `rect` is what
// is shown: the output, the whole photo.
export function baseViewFor(kind, outputView) {
  if (outputView && kind === "browse") return { ...outputView, rect: outputView.photoRect };
  return outputView;
}

// That with the view transform, if it moves the kind: where things are on screen.
export function screenViewFor(kind, baseView, transform) {
  return movesView(kind) ? transformOutputView(baseView, transform) : baseView;
}

// The view transform that fits what the kind shows of the edit (placeEdit's) to the
// stage. `geometry`: { transformedPreview, viewportSize, placement }.
export function fitTransformFor(kind, edit, { transformedPreview, viewportSize, placement }) {
  if (!isWindowView(kind) || !transformedPreview || !viewportSize || !placement) return IDENTITY_VIEW_TRANSFORM;
  const { outputView } = placeEdit(edit, zoomFor(kind), transformedPreview, placement);
  return fitViewTransformToStage(baseViewFor(kind, outputView).rect, viewportSize, placement);
}

// The view transform once an undo or redo has put the document `after` in place of
// `before`: `fitted`, the one that fits it, for an output of another shape. Otherwise
// the view stays as it is.
export function viewAfterStep(view, before, after, fitted) {
  return sameOutputShape(before, after) ? view : fitted;
}

// The same once another picture of the photo is in the place of one: `before` and `after`,
// the rects the view moves (baseViewFor's). They can be of one shape and not as large, as a
// square of a 3:2 photo and of a square one are: what is seen stays where it is on the stage.
export function viewOnPicture(view, before, after, fitted) {
  const by = [before.width / after.width, before.height / after.height];
  if (Math.abs(by[0] / by[1] - 1) > 0.005) return fitted;
  const scale = view.scale * by[0];
  return {
    scale,
    x: view.x + view.scale * before.x - scale * after.x,
    y: view.y + view.scale * before.y - scale * after.y,
  };
}

// How much of the picture must remain in sight when the view is moved: keeps a
// drag or a flick from flinging it off-screen (review F5), or under the panel.
const PAN_MIN_VISIBLE = 80;

// `transform` with its pan held to that; `rect` is the picture before it.
export function clampViewPan(transform, rect, viewport) {
  if (!rect || !viewport?.width) return transform;
  const { scale } = transform;
  // Between the layers panel, while it is open, and the panel on the right, the stage with its
  // padding (imageMath's getStageBounds): those lie over the picture, and it cannot be taken
  // hold of there.
  const left = viewport.left ?? 0;
  const right = left + 2 * CANVAS_SIDE_PADDING + getStageBounds(viewport).width;
  return {
    scale,
    x: clamp(transform.x, left + PAN_MIN_VISIBLE - (rect.x + rect.width) * scale, right - PAN_MIN_VISIBLE - rect.x * scale),
    y: clamp(transform.y, PAN_MIN_VISIBLE - (rect.y + rect.height) * scale, viewport.height - PAN_MIN_VISIBLE - rect.y * scale),
  };
}

// The view transform as it is shown, the pan held to the size the picture has now:
// the wheel zooms about the middle of what the crop keeps, and out from a picture
// panned to the edge it would leave by it. It is only shown so: zoomed in again, the
// picture is back where it was.
export function shownTransformFor(kind, transform, baseView, viewport) {
  return movesView(kind) ? clampViewPan(transform, baseView?.rect, viewport) : transform;
}

// `transform` moved by these screen pixels from where it is shown; `rect` is the
// picture before it.
export function panViewBy(transform, dx, dy, { rect, viewport }) {
  const from = clampViewPan(transform, rect, viewport);
  return clampViewPan({ ...from, x: from.x + dx, y: from.y + dy }, rect, viewport);
}

// How far the view zooms out: until the picture's short side is this, which is as
// small as a wheel makes the crop box (cropGestures.wheelZoom).
const VIEW_MIN_SIDE = 48;

// How far it zooms in: until the picture is 20 times as large as it is fitted. For
// the whole photo that is as far as the crop tool goes, whose zoom it has already.
export function maxScaleFor(kind, fitScale, cropZoom) {
  return (fitScale * MAX_IMAGE_ZOOM) / zoomFor(kind, cropZoom);
}

// `transform` zoomed by `factor` about the middle of what the crop keeps, which is
// that of the stage (`placement`) before it. `rect` is the picture before it.
export function zoomViewBy(transform, factor, { rect, placement, maxScale }) {
  if (!rect || !placement) return transform;
  const smallest = VIEW_MIN_SIDE / Math.min(rect.width, rect.height);
  const scale = clamp(
    transform.scale * factor,
    Math.min(transform.scale, smallest),
    Math.max(transform.scale, maxScale),
  );
  if (scale === transform.scale) return transform;
  const by = transform.scale - scale;
  return { scale, x: transform.x + placement.centerX * by, y: transform.y + placement.centerY * by };
}
